import { db } from "@/lib/db";
import { requireRole } from "@/lib/auth";
import { formatMoney } from "@/lib/money";
import { ENTRY_LABEL, walletConfig } from "@/lib/wallet";
import { walletSummary } from "@/lib/wallet-service";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { PayoutForm, WithdrawForm } from "./wallet-forms";

const STATUS: Record<string, string> = { PENDING: "Waiting for approval", APPROVED: "Approved, payment on the way", PAID: "Paid", REJECTED: "Rejected" };

export default async function OrganizerWallet() {
  const user = await requireRole("ORGANIZER");
  const cfg = walletConfig();
  const [s, account, entries, withdrawals] = await Promise.all([
    walletSummary(user.id),
    db.payoutAccount.findUnique({ where: { userId: user.id } }),
    db.walletEntry.findMany({ where: { userId: user.id }, orderBy: { createdAt: "desc" }, take: 30, select: { id: true, type: true, amountMinor: true, note: true, createdAt: true } }),
    db.withdrawalRequest.findMany({ where: { userId: user.id }, orderBy: { createdAt: "desc" }, take: 15 }),
  ]);
  return (
    <main className="mx-auto max-w-5xl space-y-10 px-6 py-10">
      <div>
        <h1 className="text-2xl font-semibold">My wallet</h1>
        <p className="mt-1 text-sm text-muted-foreground">Your share of ticket sales made through your events and links. The money is held by Ticket9ja and paid to your bank account when you withdraw.</p>
      </div>

      <dl className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <div className="rounded-lg border p-4"><dt className="text-sm text-muted-foreground">Available</dt><dd className="mt-1 text-2xl font-semibold">{formatMoney(s.balance, "NGN")}</dd></div>
        <div className="rounded-lg border p-4"><dt className="text-sm text-muted-foreground">Pending withdrawals</dt><dd className="mt-1 text-2xl font-semibold">{formatMoney(s.pending, "NGN")}</dd><p className="mt-1 text-xs text-muted-foreground">{s.pendingCount} request(s)</p></div>
        <div className="rounded-lg border p-4"><dt className="text-sm text-muted-foreground">Total earned</dt><dd className="mt-1 text-2xl font-semibold">{formatMoney(s.earned, "NGN")}</dd></div>
        <div className="rounded-lg border p-4"><dt className="text-sm text-muted-foreground">Paid to you</dt><dd className="mt-1 text-2xl font-semibold">{formatMoney(s.paidNet, "NGN")}</dd><p className="mt-1 text-xs text-muted-foreground">after {formatMoney(s.paidFees, "NGN")} in fees</p></div>
      </dl>

      <div className="grid gap-10 lg:grid-cols-2">
        <section className="space-y-4" aria-labelledby="withdraw">
          <h2 id="withdraw" className="text-lg font-semibold">Withdraw</h2>
          <WithdrawForm balanceMinor={s.balance} feeBps={cfg.feeBps} minMinor={cfg.minMinor} hasAccount={!!account} />
        </section>
        <section className="space-y-4" aria-labelledby="payout">
          <h2 id="payout" className="text-lg font-semibold">Payout account</h2>
          <p className="text-sm text-muted-foreground">Saved once and used for every withdrawal. Changes only affect new requests.</p>
          <PayoutForm account={account ? { bankName: account.bankName, accountNumber: account.accountNumber, accountName: account.accountName } : null} />
        </section>
      </div>

      <section className="space-y-3" aria-labelledby="requests">
        <h2 id="requests" className="text-lg font-semibold">Withdrawal requests</h2>
        {withdrawals.length === 0 ? <p className="text-sm text-muted-foreground">No withdrawals yet.</p> : (
          <Table>
            <TableHeader><TableRow><TableHead>Requested</TableHead><TableHead>Amount</TableHead><TableHead>Fee</TableHead><TableHead>You receive</TableHead><TableHead>Status</TableHead></TableRow></TableHeader>
            <TableBody>
              {withdrawals.map((w) => (
                <TableRow key={w.id}>
                  <TableCell>{w.createdAt.toISOString().slice(0, 10)}</TableCell>
                  <TableCell>{formatMoney(w.amountMinor, w.currency)}</TableCell>
                  <TableCell>{formatMoney(w.feeMinor, w.currency)}</TableCell>
                  <TableCell className="font-medium">{formatMoney(w.netMinor, w.currency)}</TableCell>
                  <TableCell><Badge variant={w.status === "PAID" ? "default" : "secondary"}>{STATUS[w.status]}</Badge>{w.status === "REJECTED" && w.rejectionReason && <div className="mt-1 text-xs text-muted-foreground">{w.rejectionReason}</div>}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </section>

      <section className="space-y-3" aria-labelledby="history">
        <h2 id="history" className="text-lg font-semibold">Wallet history</h2>
        {entries.length === 0 ? <p className="text-sm text-muted-foreground">Nothing yet. Sales made through your events and links appear here once the payment is confirmed.</p> : (
          <Table>
            <TableHeader><TableRow><TableHead>Date</TableHead><TableHead>What</TableHead><TableHead>Details</TableHead><TableHead className="text-right">Amount</TableHead></TableRow></TableHeader>
            <TableBody>
              {entries.map((e) => (
                <TableRow key={e.id}>
                  <TableCell>{e.createdAt.toISOString().slice(0, 10)}</TableCell>
                  <TableCell>{ENTRY_LABEL[e.type]}</TableCell>
                  <TableCell className="text-muted-foreground">{e.note}</TableCell>
                  <TableCell className={`text-right font-medium ${e.amountMinor < 0 ? "text-destructive" : ""}`}>{e.amountMinor < 0 ? "-" : "+"}{formatMoney(Math.abs(e.amountMinor), "NGN")}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </section>
    </main>
  );
}
