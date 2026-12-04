import Link from "next/link";
import { db } from "@/lib/db";
import { formatMoney } from "@/lib/money";
import { walletOverview } from "@/lib/wallet-service";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { CreditPastButton } from "./credit-past-button";

function Card({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <div className="rounded-lg border p-4">
      <dt className="text-sm text-muted-foreground">{label}</dt>
      <dd className="mt-1 text-2xl font-semibold tabular-nums">{value}</dd>
      {note && <p className="mt-1 text-xs text-muted-foreground">{note}</p>}
    </div>
  );
}

export default async function AdminWallets() {
  const [o, organizers, balances, held, paid] = await Promise.all([
    walletOverview(),
    db.user.findMany({ where: { role: "ORGANIZER" }, select: { id: true, name: true, email: true }, orderBy: { email: "asc" } }),
    db.walletEntry.groupBy({ by: ["userId", "type"], _sum: { amountMinor: true } }),
    db.withdrawalRequest.groupBy({ by: ["userId"], where: { status: { in: ["PENDING", "APPROVED"] } }, _sum: { amountMinor: true } }),
    db.withdrawalRequest.groupBy({ by: ["userId"], where: { status: "PAID" }, _sum: { amountMinor: true } }),
  ]);
  const rows = organizers.map((u) => {
    const mine = balances.filter((b) => b.userId === u.id);
    const sum = (types: string[]) => mine.filter((b) => types.includes(b.type)).reduce((a, b) => a + (b._sum.amountMinor ?? 0), 0);
    return {
      ...u,
      available: sum(["SALE", "REFUND", "WITHDRAWAL", "WITHDRAWAL_REVERSAL"]),
      earned: sum(["SALE", "REFUND"]),
      pending: held.find((h) => h.userId === u.id)?._sum.amountMinor ?? 0,
      withdrawn: paid.find((p) => p.userId === u.id)?._sum.amountMinor ?? 0,
    };
  });
  const m = (n: number) => formatMoney(n, "NGN");
  return (
    <main className="mx-auto max-w-6xl space-y-10 px-6 py-10">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold">Wallets</h1>
          <p className="mt-1 max-w-2xl text-sm text-muted-foreground">Wallets are a record of who is owed what. All the money stays in your PayOnUs or bank account. Withdrawals are in <Link href="/admin/withdrawals" className="underline">Withdrawals</Link>.</p>
        </div>
        <CreditPastButton />
      </div>

      <section aria-labelledby="overall" className="space-y-3">
        <h2 id="overall" className="text-lg font-semibold">Overall wallet</h2>
        <dl className="grid grid-cols-2 gap-4 lg:grid-cols-4">
          <Card label="Total collected" value={m(o.collected)} note="Confirmed payments, after refunds" />
          <Card label="Owed to organizers" value={m(o.owedToOrganizers)} note="Sum of their available balances" />
          <Card label="Awaiting payout" value={m(o.awaitingPayout)} note={`${o.awaitingCount} withdrawal request(s) not yet paid`} />
          <Card label="Paid to organizers" value={m(o.paidOut)} note="After fees" />
          <Card label="Withdrawal fees earned" value={m(o.feesEarned)} note="Kept by Ticket9ja on paid withdrawals" />
          <Card label="Ticket9ja sales" value={m(o.ticket9jaSales)} note="Sales on events you own, with no organizer link" />
        </dl>
        {o.uncredited !== 0 && (
          <p role="status" className="rounded-md border p-3 text-sm">
            Collected payments and wallet credits differ by {m(Math.abs(o.uncredited))}. {o.uncredited > 0 ? "This is normally payments received before wallets existed: use Credit past paid orders." : "Wallet credits exceed confirmed payments. Check the Orders page for refunds or review items."}
          </p>
        )}
      </section>

      <section aria-labelledby="orgs" className="space-y-3">
        <h2 id="orgs" className="text-lg font-semibold">Organizer wallets</h2>
        {rows.length === 0 ? <p className="text-sm text-muted-foreground">No organizers yet.</p> : (
          <Table>
            <TableHeader><TableRow><TableHead>Organizer</TableHead><TableHead className="text-right">Available</TableHead><TableHead className="text-right">Pending payout</TableHead><TableHead className="text-right">Earned</TableHead><TableHead className="text-right">Withdrawn</TableHead></TableRow></TableHeader>
            <TableBody>
              {rows.map((r) => (
                <TableRow key={r.id}>
                  <TableCell><Link href={`/admin/wallets/${r.id}`} className="font-medium hover:underline">{r.name ?? r.email}</Link><div className="text-xs text-muted-foreground">{r.email}</div></TableCell>
                  <TableCell className={`text-right font-medium ${r.available < 0 ? "text-destructive" : ""}`}>{m(r.available)}</TableCell>
                  <TableCell className="text-right">{m(r.pending)}</TableCell>
                  <TableCell className="text-right">{m(r.earned)}</TableCell>
                  <TableCell className="text-right">{m(r.withdrawn)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </section>
    </main>
  );
}
