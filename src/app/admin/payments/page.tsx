import Link from "next/link";
import { after } from "next/server";
import { db } from "@/lib/db";
import { formatMinor, minorToMajorInput } from "@/lib/money";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { PaymentActions } from "./payment-actions";
import { CheckAll, CheckOne } from "./gateway-checks";
import { reconcileOpenPayments } from "@/lib/payments/reconcile";

type Claim = { claim?: { senderName?: string; note?: string } };

export default async function AdminPayments() {
  after(() => reconcileOpenPayments({ limit: 10 }).catch((e) => console.error("reconcile", e))); // opening this page also re-checks the gateway
  const [gateway, lastEvent, lastReject] = await Promise.all([
    db.payment.findMany({
      where: { provider: { not: "manual" }, status: { in: ["PENDING", "INITIATED"] }, order: { status: { in: ["PENDING", "EXPIRED"] } } },
      orderBy: { createdAt: "desc" }, take: 40,
      select: { id: true, provider: true, meta: true, amountMinor: true, currency: true, createdAt: true, order: { select: { reference: true, buyerName: true, status: true } } },
    }),
    db.paymentEvent.findFirst({ orderBy: { createdAt: "desc" }, select: { provider: true, type: true, createdAt: true, processedAt: true } }),
    db.platformSetting.findUnique({ where: { key: "webhook:reject" } }),
  ]);
  const reject = lastReject?.value as { provider?: string; at?: string; keySet?: boolean } | null | undefined;
  const rows = await db.payment.findMany({
    where: { provider: "manual", status: "PENDING", order: { status: "PENDING" } },
    orderBy: [{ claimedAt: { sort: "desc", nulls: "last" } }, { createdAt: "desc" }],
    take: 100,
    select: {
      id: true, amountMinor: true, currency: true, claimedAt: true, createdAt: true, meta: true,
      order: { select: { reference: true, buyerName: true, buyerEmail: true, event: { select: { title: true } } } },
    },
  });
  const claimed = rows.filter((r) => r.claimedAt).length;
  return (
    <main className="mx-auto max-w-6xl space-y-6 px-6 py-10">
      <section aria-labelledby="gw" className="space-y-3 rounded-lg border p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 id="gw" className="text-lg font-semibold">Gateway payments waiting ({gateway.length})</h2>
          <CheckAll />
        </div>
        <p className="text-sm text-muted-foreground">
          Payments through PayOnUs or Korapay confirm by themselves. If one is paid but still waiting here, press Check now: it asks the gateway directly and shows the gateway&apos;s answer or error.
        </p>
        <p className="text-xs text-muted-foreground">
          Last message from a gateway: {lastEvent ? `${lastEvent.provider} ${lastEvent.type} at ${lastEvent.createdAt.toISOString().replace("T", " ").slice(0, 16)} UTC${lastEvent.processedAt ? "" : " (not finished)"}` : "none received yet, so the gateway is not reaching the webhook"}.
          {reject?.at ? ` Last REJECTED webhook (${reject.provider}) at ${reject.at.replace("T", " ").slice(0, 16)} UTC: ${reject.keySet ? "the signature did not match, check the webhook key" : "no webhook key is set on the server"}.` : ""}
        </p>
        {gateway.length > 0 && (
          <Table>
            <TableHeader><TableRow><TableHead>Order</TableHead><TableHead>Method</TableHead><TableHead>Amount</TableHead><TableHead>Started (UTC)</TableHead><TableHead>Action</TableHead></TableRow></TableHeader>
            <TableBody>
              {gateway.map((g) => (
                <TableRow key={g.id}>
                  <TableCell><div className="font-mono text-xs">{g.order.reference}</div><div className="text-xs text-muted-foreground">{g.order.buyerName}{g.order.status === "EXPIRED" ? " (reservation expired)" : ""}</div></TableCell>
                  <TableCell>{g.provider}{(g.meta as { expired?: boolean } | null)?.expired ? <div className="text-xs text-destructive">expired at the gateway</div> : null}</TableCell>
                  <TableCell className="whitespace-nowrap">{formatMinor(g.amountMinor, g.currency)}</TableCell>
                  <TableCell className="whitespace-nowrap text-xs">{g.createdAt.toISOString().replace("T", " ").slice(0, 16)}</TableCell>
                  <TableCell><CheckOne paymentId={g.id} /></TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </section>
      <h1 className="text-2xl font-semibold">Bank transfers to verify</h1>
      <p className="text-sm text-muted-foreground">
        Check each transfer on the bank statement (VFD MFB, Ticket9ja account). Match the amount and the order reference in the description, then confirm.
        {" "}{claimed} reported, {rows.length - claimed} not yet reported by the customer. See also <Link href="/admin/orders" className="underline">all orders</Link>.
      </p>
      {rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">Nothing is waiting for verification.</p>
      ) : (
        <Table>
          <TableHeader><TableRow><TableHead>Order</TableHead><TableHead>Buyer</TableHead><TableHead>Expected</TableHead><TableHead>Customer said</TableHead><TableHead>Action</TableHead></TableRow></TableHeader>
          <TableBody>
            {rows.map((r) => {
              const c = (r.meta as Claim | null)?.claim;
              return (
                <TableRow key={r.id}>
                  <TableCell><div className="font-mono text-xs">{r.order.reference}</div><div className="text-xs text-muted-foreground">{r.order.event.title}</div></TableCell>
                  <TableCell><div>{r.order.buyerName}</div><div className="text-xs text-muted-foreground">{r.order.buyerEmail}</div></TableCell>
                  <TableCell className="whitespace-nowrap font-medium">{formatMinor(r.amountMinor, r.currency)}</TableCell>
                  <TableCell>
                    {r.claimedAt ? (
                      <><Badge>Reported</Badge><div className="mt-1 text-sm">{c?.senderName}</div>{c?.note && <div className="text-xs text-muted-foreground">{c.note}</div>}<div className="text-xs text-muted-foreground">{r.claimedAt.toISOString().replace("T", " ").slice(0, 16)} UTC</div></>
                    ) : (
                      <Badge variant="secondary">Not reported yet</Badge>
                    )}
                  </TableCell>
                  <TableCell><PaymentActions paymentId={r.id} expectedAmount={minorToMajorInput(r.amountMinor)} /></TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      )}
    </main>
  );
}
