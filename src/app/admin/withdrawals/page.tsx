import Link from "next/link";
import { db } from "@/lib/db";
import { formatMoney } from "@/lib/money";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { WithdrawalActions } from "./withdrawal-actions";

export default async function AdminWithdrawals() {
  const [open, recent] = await Promise.all([
    db.withdrawalRequest.findMany({ where: { status: { in: ["PENDING", "APPROVED"] } }, orderBy: { createdAt: "asc" }, include: { user: { select: { id: true, name: true, email: true } } } }),
    db.withdrawalRequest.findMany({ where: { status: { in: ["PAID", "REJECTED"] } }, orderBy: { updatedAt: "desc" }, take: 30, include: { user: { select: { name: true, email: true } } } }),
  ]);
  return (
    <main className="mx-auto max-w-6xl space-y-10 px-6 py-10">
      <div>
        <h1 className="text-2xl font-semibold">Withdrawal requests</h1>
        <p className="mt-1 text-sm text-muted-foreground">Approve a request, send the money to the account shown, then mark it paid. Rejecting returns the full amount to the organizer&apos;s wallet. See <Link href="/admin/wallets" className="underline">all wallets</Link>.</p>
      </div>

      <section className="space-y-3" aria-labelledby="open">
        <h2 id="open" className="text-lg font-semibold">Waiting for you ({open.length})</h2>
        {open.length === 0 ? <p className="text-sm text-muted-foreground">No open requests.</p> : (
          <Table>
            <TableHeader><TableRow><TableHead>Organizer</TableHead><TableHead>Requested</TableHead><TableHead>Pay this account</TableHead><TableHead className="text-right">Send</TableHead><TableHead>Status</TableHead><TableHead>Action</TableHead></TableRow></TableHeader>
            <TableBody>
              {open.map((w) => (
                <TableRow key={w.id}>
                  <TableCell><Link href={`/admin/wallets/${w.user.id}`} className="hover:underline">{w.user.name ?? w.user.email}</Link><div className="text-xs text-muted-foreground">{w.user.email}</div></TableCell>
                  <TableCell><div>{formatMoney(w.amountMinor, w.currency)}</div><div className="text-xs text-muted-foreground">fee {formatMoney(w.feeMinor, w.currency)} | {w.createdAt.toISOString().slice(0, 10)}</div></TableCell>
                  <TableCell><div className="font-mono">{w.accountNumber}</div><div className="text-xs">{w.bankName}</div><div className="text-xs text-muted-foreground">{w.accountName}</div></TableCell>
                  <TableCell className="text-right text-base font-semibold">{formatMoney(w.netMinor, w.currency)}</TableCell>
                  <TableCell><Badge variant={w.status === "APPROVED" ? "default" : "secondary"}>{w.status}</Badge></TableCell>
                  <TableCell><WithdrawalActions id={w.id} status={w.status as "PENDING" | "APPROVED"} /></TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </section>

      <section className="space-y-3" aria-labelledby="done">
        <h2 id="done" className="text-lg font-semibold">Recently finished</h2>
        {recent.length === 0 ? <p className="text-sm text-muted-foreground">Nothing yet.</p> : (
          <Table>
            <TableHeader><TableRow><TableHead>Organizer</TableHead><TableHead>Requested</TableHead><TableHead>Fee kept</TableHead><TableHead>Paid</TableHead><TableHead>Result</TableHead></TableRow></TableHeader>
            <TableBody>
              {recent.map((w) => (
                <TableRow key={w.id}>
                  <TableCell>{w.user.name ?? w.user.email}</TableCell>
                  <TableCell>{formatMoney(w.amountMinor, w.currency)}</TableCell>
                  <TableCell>{w.status === "PAID" ? formatMoney(w.feeMinor, w.currency) : "-"}</TableCell>
                  <TableCell>{w.status === "PAID" ? formatMoney(w.netMinor, w.currency) : "-"}</TableCell>
                  <TableCell><Badge variant={w.status === "PAID" ? "default" : "secondary"}>{w.status}</Badge>{w.payoutReference && <span className="ml-2 text-xs text-muted-foreground">{w.payoutReference}</span>}{w.rejectionReason && <div className="text-xs text-muted-foreground">{w.rejectionReason}</div>}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </section>
    </main>
  );
}
