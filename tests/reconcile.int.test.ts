import { afterAll, beforeAll, describe, expect, it } from "vitest";

const url = process.env.TEST_DATABASE_URL;
if (url) process.env.DATABASE_URL = url;
process.env.PAYMENT_PROVIDERS = "mock";
delete process.env.PAYMENT_PROVIDER;

describe.skipIf(!url)("re-checking gateway payments (database)", () => {
  let pay: typeof import("@/lib/payments/service");
  let rec: typeof import("@/lib/payments/reconcile");
  let checkout: typeof import("@/lib/checkout").checkout;
  let db: typeof import("@/lib/db").db;
  let orgId: string, eventId: string;
  const suffix = Date.now();
  const buyer = { buyerName: "Rec Buyer", buyerEmail: `rec-${suffix}@buyer.local` };

  async function pending() {
    const tt = await db.ticketType.create({ data: { eventId, name: `T${Math.random()}`, priceMinor: 500000, quantityTotal: 20 } });
    const r = await checkout({ eventId, ...buyer, lines: [{ ticketTypeId: tt.id, quantity: 1 }] });
    const order = await db.order.findUniqueOrThrow({ where: { reference: r.reference } });
    const { authorizationUrl } = await pay.startPayment(order.reference, "http://localhost:3000");
    return { order, ref: authorizationUrl!.split("/").pop()! };
  }
  const gateway = (ref: string, amountMinor: number, status = "success") =>
    db.platformSetting.upsert({ where: { key: `mockgw:${ref}` }, create: { key: `mockgw:${ref}`, value: { status, amountMinor, currency: "NGN" } }, update: { value: { status, amountMinor, currency: "NGN" } } });

  beforeAll(async () => {
    pay = await import("@/lib/payments/service");
    rec = await import("@/lib/payments/reconcile");
    checkout = (await import("@/lib/checkout")).checkout;
    db = (await import("@/lib/db")).db;
    orgId = (await db.user.create({ data: { email: `rec-${suffix}@test.local`, passwordHash: "x", role: "ORGANIZER" } })).id;
    eventId = (await db.event.create({ data: { organizerId: orgId, title: "Rec", slug: `rec-${suffix}`, description: "d", status: "PUBLISHED", startsAt: new Date(Date.now() + 864e5), endsAt: new Date(Date.now() + 2 * 864e5) } })).id;
  });

  afterAll(async () => {
    delete process.env.PAYMENT_PROVIDERS;
    await db.emailOutbox.deleteMany({ where: { to: buyer.buyerEmail } });
    await db.walletEntry.deleteMany({ where: { order: { eventId } } });
    await db.payment.deleteMany({ where: { order: { eventId } } });
    await db.ticket.deleteMany({ where: { eventId } });
    await db.orderItem.deleteMany({ where: { order: { eventId } } });
    await db.order.deleteMany({ where: { eventId } });
    await db.ticketType.deleteMany({ where: { eventId } });
    await db.event.deleteMany({ where: { id: eventId } });
    await db.platformSetting.deleteMany({ where: { key: { startsWith: "mockgw:P9-" } } });
    await db.auditLog.deleteMany({ where: { OR: [{ actorId: orgId }, { entityType: { in: ["Order", "Payment"] } }] } });
    await db.user.deleteMany({ where: { id: orgId } });
    await db.$disconnect();
  });

  it("confirms a paid order the webhook never reported, and leaves unpaid ones waiting", async () => {
    const paid = await pending();
    const unpaid = await pending();
    await gateway(paid.ref, paid.order.totalMinor); // the gateway has the money; no webhook ever arrived
    const r = await rec.reconcileOpenPayments({ limit: 200 });
    expect(r.issued).toBeGreaterThanOrEqual(1);
    expect((await db.order.findUniqueOrThrow({ where: { id: paid.order.id } })).status).toBe("PAID");
    expect(await db.ticket.count({ where: { orderId: paid.order.id } })).toBe(1);
    expect((await db.order.findUniqueOrThrow({ where: { id: unpaid.order.id } })).status).toBe("PENDING");
    expect(await db.ticket.count({ where: { orderId: unpaid.order.id } })).toBe(0);
  });

  it("is safe to run again and never issues tickets twice", async () => {
    const p = await pending();
    await gateway(p.ref, p.order.totalMinor);
    await Promise.all([rec.reconcileOpenPayments({ limit: 200 }), rec.reconcileOpenPayments({ limit: 200 }), rec.reconcileOpenPayments({ limit: 200 })]);
    expect(await db.ticket.count({ where: { orderId: p.order.id } })).toBe(1);
    expect((await rec.reconcileOpenPayments({ limit: 200 })).issued).toBe(0);
  });

  it("sends a wrong amount to review instead of issuing tickets", async () => {
    const p = await pending();
    await gateway(p.ref, p.order.totalMinor - 100);
    await rec.reconcileOpenPayments({ limit: 200 });
    expect((await db.payment.findFirstOrThrow({ where: { providerReference: p.ref } })).status).toBe("REVIEW");
    expect(await db.ticket.count({ where: { orderId: p.order.id } })).toBe(0);
  });

  it("flags an expired payment window without closing it, and still honours a payment that arrives late", async () => {
    const p = await pending();
    await gateway(p.ref, 0, "expired");
    await rec.reconcileOpenPayments({ limit: 200 });
    const flagged = await db.payment.findFirstOrThrow({ where: { providerReference: p.ref } });
    expect(flagged.status).toBe("PENDING"); // still being watched
    expect((flagged.meta as { expired?: boolean }).expired).toBe(true);
    expect((await db.order.findUniqueOrThrow({ where: { id: p.order.id } })).status).toBe("PENDING");
    await gateway(p.ref, p.order.totalMinor, "success"); // the money turns up after all
    await rec.reconcileOpenPayments({ limit: 200 });
    expect((await db.order.findUniqueOrThrow({ where: { id: p.order.id } })).status).toBe("PAID");
    expect(await db.ticket.count({ where: { orderId: p.order.id } })).toBe(1);
  });
});
