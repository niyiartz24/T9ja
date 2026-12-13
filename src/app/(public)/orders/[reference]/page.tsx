import { notFound } from "next/navigation";
import { db } from "@/lib/db";
import { formatInTz } from "@/lib/events";
import { formatMinor } from "@/lib/money";
import { instructionsOf } from "@/lib/payments/instructions";
import Link from "next/link";
import { after } from "next/server";
import { maskEmail } from "@/lib/format";
import { processOutbox } from "@/lib/outbox";
import { allow } from "@/lib/rate-limit";
import { verifyOrderPayments } from "@/lib/payments/service";
import { AutoRefresh, PayButton } from "./pay-button";
import { getMethodStates, DEFAULT_UNAVAILABLE } from "@/lib/payments/availability";
import { enabledProviders } from "@/lib/payments/registry";
import { TransferClaim } from "./transfer-claim";

const STATUS: Record<string, { title: string; body: string }> = {
  PAID: { title: "Order confirmed", body: "Your tickets have been issued for this order." },
  PENDING: { title: "Awaiting payment", body: "Your tickets are held for a short time while payment is completed." },
  EXPIRED: { title: "Reservation expired", body: "This order was not completed in time and the tickets were released." },
  FAILED: { title: "Order failed", body: "Something went wrong with this order. No payment was taken." },
  CANCELLED: { title: "Order cancelled", body: "This order was cancelled." },
  REFUNDED: { title: "Order refunded", body: "This order has been refunded." },
};

const load = (reference: string) =>
  db.order.findUnique({
    where: { reference },
    include: {
      event: true,
      items: { include: { ticketType: true } },
      payments: { where: { status: { in: ["INITIATED", "PENDING"] } }, select: { id: true, provider: true, meta: true, claimedAt: true, createdAt: true }, orderBy: { createdAt: "desc" }, take: 1 },
      tickets: { orderBy: [{ ticketTypeId: "asc" }, { sequence: "asc" }], select: { id: true, code: true, qrToken: true, ticketType: { select: { name: true } } } },
    },
  });

export default async function OrderPage({ params }: { params: Promise<{ reference: string }> }) {
  const reference = (await params).reference.trim().toUpperCase();
  if (!/^T9-[0-9A-Z]{10}$/.test(reference)) notFound();
  let order = await load(reference);
  if (!order) notFound();

  // A success redirect proves nothing. Ask the gateway, via the same code path the webhook uses.
  if (order.status === "PENDING" && order.payments.length > 0 && (await allow("order-verify", 40, 60))) {
    if (await verifyOrderPayments(order.id)) order = (await load(reference)) ?? order;
  }

  if (order.status === "PAID") after(() => processOutbox(3).catch((e) => console.error("outbox", e))); // retry any unsent ticket email
  const s = STATUS[order.status];
  const paymentInFlight = order.status === "PENDING" && order.payments.length > 0;
  const latest = order.payments[0];
  const transfer = paymentInFlight ? instructionsOf(latest.meta) : null;
  const claimed = !!latest?.claimedAt;
  const methods = enabledProviders();
  const states = await getMethodStates();
  const unavailable = (name: string) => (states[name]?.available === false ? states[name].message ?? DEFAULT_UNAVAILABLE : null);
  // PayOnUs accounts only live for a short while. Treat the account as dead once the gateway says so or this many minutes have passed.
  const validMin = Number(process.env.PAYONUS_ACCOUNT_VALID_MINUTES) > 0 ? Number(process.env.PAYONUS_ACCOUNT_VALID_MINUTES) : 15;
  const deadline = latest ? new Date(latest.createdAt.getTime() + validMin * 60_000) : null;
  const gatewayExpired = latest?.provider === "payonus" && !!transfer && (((latest.meta as { expired?: boolean } | null)?.expired ?? false) || Date.now() > (deadline?.getTime() ?? Infinity));
  const others = methods.filter((m) => m.name !== latest?.provider);
  return (
    <main className="mx-auto max-w-2xl space-y-8 px-6 py-12">
      {paymentInFlight && (claimed || latest?.provider === "payonus" || latest?.provider === "korapay") && <AutoRefresh />}
      <header>
        <p className="text-sm text-muted-foreground">Order {order.reference}</p>
        <h1 className="text-2xl font-semibold">{s.title}</h1>
        <p className="mt-2 text-muted-foreground">{s.body}</p>
      </header>
      <section className="space-y-1 text-sm">
        <p className="font-medium">{order.event.title}</p>
        <p className="text-muted-foreground">{formatInTz(order.event.startsAt, order.event.timezone)}</p>
        <p className="text-muted-foreground">Tickets for {maskEmail(order.buyerEmail)}</p>
        {order.referralCode && <p className="text-muted-foreground">Referral code <span className="font-mono">{order.referralCode}</span></p>}
      </section>
      <ul className="divide-y rounded-lg border text-sm">
        {order.items.map((it) => (
          <li key={it.id} className="flex justify-between p-4">
            <span>{it.quantity} x {it.ticketType.name}</span>
            <span>{formatMinor(it.unitPriceMinor * it.quantity, order.currency)}</span>
          </li>
        ))}
        <li className="flex justify-between p-4 font-semibold"><span>Total</span><span>{order.totalMinor === 0 ? "Free" : formatMinor(order.totalMinor, order.currency)}</span></li>
      </ul>
      {order.status === "PAID" && (
        <section className="space-y-3">
          <p className="text-sm text-muted-foreground">We have emailed your tickets to {maskEmail(order.buyerEmail)}. You can also open them here.</p>
          <ul className="divide-y rounded-lg border text-sm">
            {order.tickets.map((t) => (
              <li key={t.id} className="flex items-center justify-between p-4">
                <span>{t.ticketType.name} <span className="font-mono text-xs text-muted-foreground">{t.code}</span></span>
                <Link href={`/t/${t.qrToken}`} className="underline">Open ticket</Link>
              </li>
            ))}
          </ul>
        </section>
      )}
      {order.status === "PENDING" && order.totalMinor > 0 && (
        <div className="space-y-4">
          {transfer && gatewayExpired && (
            <section role="alert" className="space-y-2 rounded-lg border border-destructive p-4 text-sm">
              <h2 className="font-semibold">This payment account has expired</h2>
              <p>Do not send money to the old account details: it will not reach us. Get new account details below and pay within {validMin} minutes.</p>
            </section>
          )}
          {transfer && !gatewayExpired && (
            <section aria-labelledby="transfer" className="space-y-3 rounded-lg border p-4 text-sm">
              <h2 id="transfer" className="font-semibold">{latest?.provider === "payonus" ? "Pay with PayOnUs" : "Pay by bank transfer"}</h2>
              <p className="text-muted-foreground">Transfer exactly {formatMinor(transfer.amountMinor, order.currency)} to this account from any bank app.</p>
              <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">
                <dt className="text-muted-foreground">Bank</dt><dd className="font-medium">{transfer.bankName}</dd>
                <dt className="text-muted-foreground">Account number</dt><dd className="font-mono text-base font-semibold">{transfer.accountNumber}</dd>
                <dt className="text-muted-foreground">Account name</dt><dd>{transfer.accountName}</dd>
                <dt className="text-muted-foreground">Amount</dt><dd className="font-semibold">{formatMinor(transfer.amountMinor, order.currency)}</dd>
              </dl>
              {transfer.narration && <p>Put this reference as the transfer description: <span className="font-mono font-semibold">{transfer.narration}</span></p>}
              {latest?.provider === "payonus" ? (
                <>
                  {deadline && <p className="font-medium text-destructive">Pay before {formatInTz(deadline, order.event.timezone)} ({validMin} minutes). After that this account stops working, and money sent to it will not reach us.</p>}
                  <p className="text-xs text-muted-foreground">This account is for this order only. Send the exact amount, once. Your payment is detected automatically and this page updates by itself.</p>
                  <p role="status" className="text-muted-foreground">Waiting for your payment...</p>
                </>
              ) : (
                <>
                  <p className="text-xs text-muted-foreground">Send the exact amount, once. We confirm payments by hand, so it can take a little while.</p>
                  {claimed ? (
                    <p role="status" className="rounded-md border p-3">We have your payment notice and are checking it. Your tickets will be emailed as soon as it is confirmed, and this page will update.</p>
                  ) : (
                    <TransferClaim reference={order.reference} defaultName={order.buyerName} />
                  )}
                </>
              )}
            </section>
          )}
          {paymentInFlight && !transfer && (
            <p role="status" className="rounded-md border p-3 text-sm text-muted-foreground">If you have just paid, we are confirming it now. This page updates by itself and your tickets are emailed as soon as it is confirmed.</p>
          )}
          {order.expiresAt && <p className="text-sm text-muted-foreground">Held until {formatInTz(order.expiresAt, order.event.timezone)}.</p>}
          {!transfer && methods.length === 0 && <p className="text-sm text-destructive">Online payment is not available right now. Please try again later.</p>}
          {!transfer && methods.map((m, i) => (
            <PayButton key={m.name} reference={order.reference} provider={m.name} label={paymentInFlight && i === 0 ? `${m.label} again` : m.label} description={m.description} unavailable={unavailable(m.name)} variant={i === 0 ? "default" : "outline"} />
          ))}
          {transfer && (
            <div className="space-y-2">
              {latest?.provider === "payonus" && <PayButton reference={order.reference} provider="payonus" fresh label="Get new account details" variant="outline" />}
              {others.length > 0 && <p className="text-xs text-muted-foreground">Prefer another way to pay?</p>}
              {others.map((m) => <PayButton key={m.name} reference={order.reference} provider={m.name} label={m.label} description={m.description} unavailable={unavailable(m.name)} variant="outline" />)}
            </div>
          )}
        </div>
      )}
    </main>
  );
}
