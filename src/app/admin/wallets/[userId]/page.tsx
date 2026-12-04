import Link from "next/link";
import { notFound } from "next/navigation";
import { db } from "@/lib/db";
import { formatMoney } from "@/lib/money";
import { ENTRY_LABEL } from "@/lib/wallet";
import { walletSummary } from "@/lib/wallet-service";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

export default async function AdminWalletDetail({ params }: { params: Promise<{ userId: string }> }) {
  const { userId } = await params;
  const user = await db.user.findUnique({ where: { id: userId }, select: { id: true, name: true, email: true, role: true, referralCode: true, payoutAccount: true } });
  if (!user || (user.role !== "ORGANIZER" && user.role !== "SUPER_ADMIN")) notFound();
  const [s, entries, withdrawals] = await Promise.all([
    walletSummary(userId),
    db.walletEntry.findMany({ where: { userId }, orderBy: { createdAt: "desc" }, take: 100, select: { id: true, type: true, amountMinor: true, note: true, createdAt: true } }),
    db.withdrawalRequest.findMany({ where: { userId }, orderBy: { createdAt: "desc" }, take: 30 }),
  ]);
  const m = (n: number) => formatMoney(n, "NGN");
  return (
    <main className="mx-auto max-w-5xl space-y-8 px-6 py-10">
      <p className="text-sm"><Link href="/admin/wallets" className="text-muted-foreground hover:underline">All wallets</Link></p>
      <div>
        <h1 className="text-2xl font-semibold">{user.name ?? user.email}</h1>
        <p className="text-sm text-muted-foreground">{user.email}{user.referralCode ? ` | referral code ${user.referralCode}` : ""}</p>
        {user.payoutAccount && <p className="mt-1 text-sm">Payout account: <span className="font-mono">{user.payoutAccount.accountNumber}</span>, {user.payoutAccount.bankName}, {user.payoutAccount.accountName}</p>}
      </div>
      <dl className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <div className="rounded-lg border p-4"><dt className="text-sm text-muted-foreground">Available</dt><dd className="mt-1 text-2xl font-semibold">{m(s.balance)}</dd></div>
        <div className="rounded-lg border p-4"><dt className="text-sm text-muted-foreground">Pending payout</dt><dd className="mt-1 text-2xl font-semibold">{m(s.pending)}</dd></div>
        <div className="rounded-lg border p-4"><dt className="text-sm text-muted-foreground">Earned</dt><dd className="mt-1 text-2xl font-semibold">{m(s.earned)}</dd></div>
        <div className="rounded-lg border p-4"><dt className="text-sm text-muted-foreground">Paid out (net)</dt><dd className="mt-1 text-2xl font-semibold">{m(s.paidNet)}</dd></div>
      </dl>
      <section className="space-y-3">
        <h2 className="text-lg font-semibold">Withdrawals</h2>
        {withdrawals.length === 0 ? <p className="text-sm text-muted-foreground">None.</p> : (
          <Table>
            <TableHeader><TableRow><TableHead>Requested</TableHead><TableHead>Amount</TableHead><TableHead>Fee</TableHead><TableHead>Paid</TableHead><TableHead>Status</TableHead></TableRow></TableHeader>
            <TableBody>{withdrawals.map((w) => (
              <TableRow key={w.id}><TableCell>{w.createdAt.toISOString().slice(0, 10)}</TableCell><TableCell>{m(w.amountMinor)}</TableCell><TableCell>{m(w.feeMinor)}</TableCell><TableCell>{m(w.netMinor)}</TableCell><TableCell><Badge variant={w.status === "PAID" ? "default" : "secondary"}>{w.status}</Badge></TableCell></TableRow>
            ))}</TableBody>
          </Table>
        )}
      </section>
      <section className="space-y-3">
        <h2 className="text-lg font-semibold">Statement</h2>
        {entries.length === 0 ? <p className="text-sm text-muted-foreground">No entries.</p> : (
          <Table>
            <TableHeader><TableRow><TableHead>Date</TableHead><TableHead>What</TableHead><TableHead>Details</TableHead><TableHead className="text-right">Amount</TableHead></TableRow></TableHeader>
            <TableBody>{entries.map((e) => (
              <TableRow key={e.id}><TableCell>{e.createdAt.toISOString().slice(0, 16).replace("T", " ")}</TableCell><TableCell>{ENTRY_LABEL[e.type]}</TableCell><TableCell className="text-muted-foreground">{e.note}</TableCell><TableCell className={`text-right font-medium ${e.amountMinor < 0 ? "text-destructive" : ""}`}>{e.amountMinor < 0 ? "-" : "+"}{m(Math.abs(e.amountMinor))}</TableCell></TableRow>
            ))}</TableBody>
          </Table>
        )}
      </section>
    </main>
  );
}
