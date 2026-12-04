import { afterAll, beforeAll, describe, expect, it } from "vitest";

const url = process.env.TEST_DATABASE_URL;
if (url) process.env.DATABASE_URL = url;
process.env.PAYMENT_PROVIDER = "manual";
delete process.env.PAYMENT_PROVIDERS;
process.env.PAYMENT_ALERT_EMAIL = "alerts@test.local";

describe.skipIf(!url)("wallets (database)", () => {
  let w: typeof import("@/lib/wallet-service");
  let pay: typeof import("@/lib/payments/service");
  let manual: typeof import("@/lib/payments/manual-service");
  let inv: typeof import("@/lib/inventory");
  let ref: typeof import("@/lib/referral");
  let checkout: typeof import("@/lib/checkout").checkout;
  let db: typeof import("@/lib/db").db;
  const suffix = Date.now();
  let adminId: string, aId: string, bId: string, cId: string; // owner, added organizer, outsider
  let eventId: string, adminEventId: string;
  let bCode: string, cCode: string;
  const buyer = { buyerName: "Wallet Buyer", buyerEmail: `wb-${suffix}@buyer.local` };
  const PRICE = 500_000;

  const mkUser = async (n: string, role: "SUPER_ADMIN" | "ORGANIZER") =>
    (await db.user.create({ data: { email: `${n}-${suffix}@test.local`, passwordHash: "x", role } })).id;
  const mkEvent = async (organizerId: string, slug: string) =>
    (await db.event.create({ data: { organizerId, title: slug, slug: `${slug}-${suffix}`, description: "d", status: "PUBLISHED", startsAt: new Date(Date.now() + 864e5), endsAt: new Date(Date.now() + 2 * 864e5) } })).id;

  /** A paid order confirmed through the real manual-transfer flow, so the wallet hook runs exactly as in production. */
  async function paid(forEvent: string, referral?: string) {
    const tt = await db.ticketType.create({ data: { eventId: forEvent, name: `T${Math.random()}`, priceMinor: PRICE, quantityTotal: 50 } });
    const r = await checkout({ eventId: forEvent, ...buyer, lines: [{ ticketTypeId: tt.id, quantity: 1 }], referral });
    const order = await db.order.findUniqueOrThrow({ where: { reference: r.reference } });
    await pay.startPayment(order.reference, "http://localhost:3000");
    const payment = await db.payment.findFirstOrThrow({ where: { orderId: order.id } });
    expect(await manual.confirmManualPayment(adminId, payment.id, order.totalMinor)).toBe("issued");
    return { order, payment };
  }
  const entries = (orderId: string) => db.walletEntry.findMany({ where: { orderId } });
  const account = { bankName: "Test Bank", accountNumber: "0123456789", accountName: "Org Name" };

  beforeAll(async () => {
    w = await import("@/lib/wallet-service");
    pay = await import("@/lib/payments/service");
    manual = await import("@/lib/payments/manual-service");
    inv = await import("@/lib/inventory");
    ref = await import("@/lib/referral");
    checkout = (await import("@/lib/checkout")).checkout;
    db = (await import("@/lib/db")).db;
    adminId = await mkUser("wadm", "SUPER_ADMIN"); aId = await mkUser("wa", "ORGANIZER"); bId = await mkUser("wb", "ORGANIZER"); cId = await mkUser("wc", "ORGANIZER");
    eventId = await mkEvent(aId, "wallet-a");
    adminEventId = await mkEvent(adminId, "wallet-admin");
    await db.eventOrganizer.create({ data: { eventId, userId: bId } });
    bCode = await ref.ensureReferralCode(bId);
    cCode = await ref.ensureReferralCode(cId);
  });

  afterAll(async () => {
    const users = [adminId, aId, bId, cId];
    const events = [eventId, adminEventId];
    await db.walletEntry.deleteMany({ where: { userId: { in: users } } });
    await db.withdrawalRequest.deleteMany({ where: { userId: { in: users } } });
    await db.payoutAccount.deleteMany({ where: { userId: { in: users } } });
    await db.emailOutbox.deleteMany({ where: { OR: [{ to: buyer.buyerEmail }, { to: "alerts@test.local" }, { to: { contains: `-${suffix}@test.local` } }] } });
    await db.payment.deleteMany({ where: { order: { eventId: { in: events } } } });
    await db.ticket.deleteMany({ where: { eventId: { in: events } } });
    await db.orderItem.deleteMany({ where: { order: { eventId: { in: events } } } });
    await db.order.deleteMany({ where: { eventId: { in: events } } });
    await db.ticketType.deleteMany({ where: { eventId: { in: events } } });
    await db.eventOrganizer.deleteMany({ where: { eventId: { in: events } } });
    await db.event.deleteMany({ where: { id: { in: events } } });
    await db.auditLog.deleteMany({ where: { OR: [{ actorId: { in: users } }, { entityType: { in: ["Order", "Payment", "WithdrawalRequest"] } }] } });
    await db.user.deleteMany({ where: { id: { in: users } } });
    await db.$disconnect();
  });

  it("credits the organizer whose link was used, if they are on the event", async () => {
    const { order } = await paid(eventId, bCode);
    const e = await entries(order.id);
    expect(e).toHaveLength(1);
    expect(e[0]).toMatchObject({ userId: bId, type: "SALE", amountMinor: PRICE });
  });

  it("credits the event owner when there is no usable link, and ignores a link from an organizer who is not on the event", async () => {
    const plain = await paid(eventId);
    expect((await entries(plain.order.id))[0].userId).toBe(aId);
    const crafted = await paid(eventId, cCode); // C is not on this event
    expect((await entries(crafted.order.id))[0].userId).toBe(aId);
    expect(await db.walletEntry.count({ where: { userId: cId } })).toBe(0);
  });

  it("credits the Super Admin wallet for sales on an event the admin owns", async () => {
    const { order } = await paid(adminEventId);
    expect((await entries(order.id))[0].userId).toBe(adminId);
  });

  it("credits an order exactly once and never for free tickets", async () => {
    const { order } = await paid(eventId, bCode);
    expect(await db.$transaction((tx) => w.creditSale(tx, order.id))).toBe(false);
    expect(await entries(order.id)).toHaveLength(1);
    const free = await db.ticketType.create({ data: { eventId, name: "Free", priceMinor: 0, quantityTotal: 5 } });
    const r = await checkout({ eventId, ...buyer, lines: [{ ticketTypeId: free.id, quantity: 1 }], referral: bCode });
    const freeOrder = await db.order.findUniqueOrThrow({ where: { reference: r.reference } });
    expect(await entries(freeOrder.id)).toHaveLength(0);
  });

  it("takes the credit back when the order is refunded, once", async () => {
    const { order, payment } = await paid(eventId, bCode);
    const before = await w.balanceOf(bId);
    await pay.refundPayment(adminId, payment.id);
    expect(await w.balanceOf(bId)).toBe(before - PRICE);
    const e = await entries(order.id);
    expect(e.map((x) => x.type).sort()).toEqual(["REFUND", "SALE"]);
    expect(await db.$transaction((tx) => w.reverseSale(tx, order.id))).toBe(false);
    expect(await w.balanceOf(bId)).toBe(before - PRICE);
  });

  it("catches up orders that were paid before wallets existed, once", async () => {
    const tt = await db.ticketType.create({ data: { eventId, name: "Old", priceMinor: PRICE, quantityTotal: 5 } });
    const r = await checkout({ eventId, ...buyer, lines: [{ ticketTypeId: tt.id, quantity: 1 }] });
    const order = await db.order.findUniqueOrThrow({ where: { reference: r.reference } });
    await inv.confirmOrderSale(order.id); // paid without going through the new hook
    expect(await entries(order.id)).toHaveLength(0);
    expect(await w.creditPastSales()).toBeGreaterThanOrEqual(1);
    expect((await entries(order.id))[0].userId).toBe(aId);
    expect(await w.creditPastSales()).toBe(0);
  });

  describe("withdrawals", () => {
    it("needs a payout account, a valid amount and enough balance", async () => {
      await paid(eventId, bCode); await paid(eventId, bCode); await paid(eventId, bCode); // top B up
      await expect(w.requestWithdrawal(bId, 200_000)).rejects.toThrow(/payout account/i);
      await expect(w.savePayoutAccount(bId, { ...account, accountNumber: "123" })).rejects.toThrow(/10 digits/);
      await w.savePayoutAccount(bId, account);
      await expect(w.requestWithdrawal(bId, 50_000)).rejects.toThrow(/minimum/i);
      await expect(w.requestWithdrawal(bId, 0)).rejects.toThrow();
      const balance = await w.balanceOf(bId);
      await expect(w.requestWithdrawal(bId, balance + 1)).rejects.toThrow(/up to/i);
      await expect(w.requestWithdrawal(cId, 200_000)).rejects.toThrow(/payout account/i);
      await expect(w.requestWithdrawal(adminId, 200_000)).rejects.toThrow(/only organizers/i);
    });

    it("holds the full amount, records a 2.5% fee, and alerts the admin", async () => {
      const before = await w.balanceOf(bId);
      const overview = await w.walletOverview();
      const req = await w.requestWithdrawal(bId, 1_000_000);
      expect(req).toMatchObject({ amountMinor: 1_000_000, feeMinor: 25_000, netMinor: 975_000, status: "PENDING", accountNumber: account.accountNumber });
      expect(await w.balanceOf(bId)).toBe(before - 1_000_000);
      expect(await db.emailOutbox.count({ where: { dedupeKey: `withdrawal-request:${req.id}` } })).toBe(1);
      const after = await w.walletOverview();
      expect(after.awaitingPayout - overview.awaitingPayout).toBe(1_000_000);
      expect(after.owedToOrganizers - overview.owedToOrganizers).toBe(-1_000_000);
      // changing the payout account later does not change an existing request
      await w.savePayoutAccount(bId, { ...account, accountNumber: "9999999999" });
      expect((await db.withdrawalRequest.findUniqueOrThrow({ where: { id: req.id } })).accountNumber).toBe(account.accountNumber);
      await w.savePayoutAccount(bId, account);
    });

    it("never lets simultaneous requests overdraw a wallet", async () => {
      await w.savePayoutAccount(cId, account);
      await db.walletEntry.create({ data: { userId: cId, type: "SALE", amountMinor: 1_000_000, note: "test credit" } });
      const results = await Promise.allSettled(Array.from({ length: 5 }, () => w.requestWithdrawal(cId, 600_000)));
      expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
      expect(await w.balanceOf(cId)).toBe(400_000);
    });

    it("walks a request through approve and paid, and records the fee as earned", async () => {
      const overview = await w.walletOverview();
      const req = await w.requestWithdrawal(bId, 200_000);
      await expect(w.markWithdrawalPaid(adminId, req.id, "REF1")).rejects.toThrow(/approve/i);
      await w.approveWithdrawal(adminId, req.id);
      await expect(w.approveWithdrawal(adminId, req.id)).rejects.toThrow(/only pending/i);
      await w.markWithdrawalPaid(adminId, req.id, "TRANSFER-123");
      await expect(w.rejectWithdrawal(adminId, req.id, "too late")).rejects.toThrow(/no longer/i);
      const done = await db.withdrawalRequest.findUniqueOrThrow({ where: { id: req.id } });
      expect(done).toMatchObject({ status: "PAID", payoutReference: "TRANSFER-123", decidedById: adminId });
      const after = await w.walletOverview();
      expect(after.paidOut - overview.paidOut).toBe(195_000);
      expect(after.feesEarned - overview.feesEarned).toBe(5_000);
      expect(await db.emailOutbox.count({ where: { dedupeKey: { in: [`withdrawal-update:${req.id}:APPROVED`, `withdrawal-update:${req.id}:PAID`] } } })).toBe(2);
    });

    it("returns the full amount when a request is rejected, before or after approval, and only once", async () => {
      const before = await w.balanceOf(bId);
      const a = await w.requestWithdrawal(bId, 300_000);
      await expect(w.rejectWithdrawal(adminId, a.id, "")).rejects.toThrow(/reason/i);
      await w.rejectWithdrawal(adminId, a.id, "Bank details look wrong");
      expect(await w.balanceOf(bId)).toBe(before);
      await expect(w.rejectWithdrawal(adminId, a.id, "again")).rejects.toThrow(/no longer/i);
      expect(await w.balanceOf(bId)).toBe(before);

      const b = await w.requestWithdrawal(bId, 300_000);
      await w.approveWithdrawal(adminId, b.id);
      await w.rejectWithdrawal(adminId, b.id, "Cannot pay right now");
      expect(await w.balanceOf(bId)).toBe(before);
      expect((await db.withdrawalRequest.findUniqueOrThrow({ where: { id: b.id } })).rejectionReason).toMatch(/Cannot pay/);
    });

    it("keeps every wallet private to its owner", async () => {
      const b = await w.walletSummary(bId);
      const c = await w.walletSummary(cId);
      expect(b.balance).toBe(await w.balanceOf(bId));
      expect(c.balance).toBe(400_000);
      expect(b.earned).not.toBe(c.earned);
    });
  });
});
