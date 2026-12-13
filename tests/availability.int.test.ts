import { afterAll, beforeAll, describe, expect, it } from "vitest";

const url = process.env.TEST_DATABASE_URL;
if (url) process.env.DATABASE_URL = url;
process.env.PAYMENT_PROVIDERS = "manual,mock";
delete process.env.PAYMENT_PROVIDER;

describe.skipIf(!url)("switching payment methods off (database)", () => {
  let pay: typeof import("@/lib/payments/service");
  let av: typeof import("@/lib/payments/availability");
  let checkout: typeof import("@/lib/checkout").checkout;
  let db: typeof import("@/lib/db").db;
  let adminId: string, orgId: string, eventId: string;
  const suffix = Date.now();
  const buyer = { buyerName: "Switch Buyer", buyerEmail: `sw-${suffix}@buyer.local` };

  async function order() {
    const tt = await db.ticketType.create({ data: { eventId, name: `T${Math.random()}`, priceMinor: 500000, quantityTotal: 20 } });
    const r = await checkout({ eventId, ...buyer, lines: [{ ticketTypeId: tt.id, quantity: 1 }] });
    return db.order.findUniqueOrThrow({ where: { reference: r.reference } });
  }

  beforeAll(async () => {
    pay = await import("@/lib/payments/service");
    av = await import("@/lib/payments/availability");
    checkout = (await import("@/lib/checkout")).checkout;
    db = (await import("@/lib/db")).db;
    adminId = (await db.user.create({ data: { email: `swadm-${suffix}@test.local`, passwordHash: "x", role: "SUPER_ADMIN" } })).id;
    orgId = (await db.user.create({ data: { email: `sworg-${suffix}@test.local`, passwordHash: "x", role: "ORGANIZER" } })).id;
    eventId = (await db.event.create({ data: { organizerId: orgId, title: "Switch", slug: `switch-${suffix}`, description: "d", status: "PUBLISHED", startsAt: new Date(Date.now() + 864e5), endsAt: new Date(Date.now() + 2 * 864e5) } })).id;
  });

  afterAll(async () => {
    delete process.env.PAYMENT_PROVIDERS;
    await db.platformSetting.deleteMany({ where: { key: "payment-methods" } });
    await db.emailOutbox.deleteMany({ where: { to: buyer.buyerEmail } });
    await db.payment.deleteMany({ where: { order: { eventId } } });
    await db.orderItem.deleteMany({ where: { order: { eventId } } });
    await db.order.deleteMany({ where: { eventId } });
    await db.ticketType.deleteMany({ where: { eventId } });
    await db.event.deleteMany({ where: { id: eventId } });
    await db.auditLog.deleteMany({ where: { OR: [{ actorId: { in: [adminId, orgId] } }, { entityType: { in: ["Order", "PaymentMethod"] } }] } });
    await db.user.deleteMany({ where: { id: { in: [adminId, orgId] } } });
    await db.$disconnect();
  });

  it("blocks a switched-off method with the admin's message, while other methods keep working", async () => {
    await av.setMethodState(adminId, "mock", false, "Mock gateway is down for maintenance");
    const o = await order();
    await expect(pay.startPayment(o.reference, "http://localhost:3000", { provider: "mock" })).rejects.toThrow(/down for maintenance/);
    expect(await db.payment.count({ where: { orderId: o.id } })).toBe(0);
    await pay.startPayment(o.reference, "http://localhost:3000", { provider: "manual" });
    expect(await db.payment.count({ where: { orderId: o.id, provider: "manual" } })).toBe(1);
    expect((await av.getMethodStates()).mock).toEqual({ available: false, message: "Mock gateway is down for maintenance" });
  });

  it("uses a default message, and switching back on restores the method", async () => {
    await av.setMethodState(adminId, "mock", false, "   ");
    const o = await order();
    await expect(pay.startPayment(o.reference, "http://localhost:3000", { provider: "mock" })).rejects.toThrow(/temporarily unavailable/i);
    await av.setMethodState(adminId, "mock", true, "");
    expect((await pay.startPayment(o.reference, "http://localhost:3000", { provider: "mock" })).authorizationUrl).toMatch(/mock-pay/);
    expect(await db.auditLog.count({ where: { action: { in: ["payment_method.disabled", "payment_method.enabled"] }, actorId: adminId } })).toBeGreaterThanOrEqual(3);
  });

  it("does not store webhooks about payments that are not ours", async () => {
    const mock = await import("@/lib/payments/mock");
    const before = await db.paymentEvent.count();
    const raw = JSON.stringify({ id: `evt-${suffix}`, type: "charge.success", reference: "P9-not-ours" });
    const r = await pay.processWebhook("mock", raw, new Headers({ "x-mock-signature": mock.signMock(raw) }));
    expect(r).toEqual({ handled: false, duplicate: false });
    expect(await db.paymentEvent.count()).toBe(before);
  });
});
