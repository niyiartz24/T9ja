import type { Prisma, PrismaClient } from "@prisma/client";
import { db } from "@/lib/db";
import { formatMinor } from "@/lib/money";
import { enqueueEmail } from "@/lib/outbox";
import { payoutAccountSchema, walletConfig, withdrawalSplit } from "@/lib/wallet";

/**
 * Wallets are a ledger. Nothing here moves money: payments stay in the gateway or bank account, and these rows record
 * who is owed what. Balances are always the sum of a wallet's entries, so there is no stored balance that can drift.
 */
export class WalletError extends Error {}

type Tx = Prisma.TransactionClient;
type Client = Tx | PrismaClient;

export async function balanceOf(userId: string, client: Client = db): Promise<number> {
  const r = await client.walletEntry.aggregate({ where: { userId }, _sum: { amountMinor: true } });
  return r._sum.amountMinor ?? 0;
}

/**
 * Credits a confirmed, paid order to ONE wallet. The money goes to the organizer whose link was used, but only if that
 * organizer is on the event (its owner or an organizer added to it). Otherwise it goes to the event owner, so nobody can
 * earn from an event that is not theirs by putting their code on someone else's link. Idempotent per order.
 */
export async function creditSale(tx: Tx, orderId: string): Promise<boolean> {
  const order = await tx.order.findUnique({
    where: { id: orderId },
    select: {
      reference: true, status: true, totalMinor: true, currency: true, referralCode: true,
      event: { select: { organizerId: true, collaborators: { select: { userId: true } } } },
    },
  });
  if (!order || order.status !== "PAID" || order.totalMinor <= 0) return false;
  let recipient = order.event.organizerId;
  if (order.referralCode) {
    const ref = await tx.user.findFirst({ where: { referralCode: order.referralCode, status: "ACTIVE" }, select: { id: true } });
    if (ref && (ref.id === order.event.organizerId || order.event.collaborators.some((c) => c.userId === ref.id))) recipient = ref.id;
  }
  const r = await tx.walletEntry.createMany({
    data: [{ userId: recipient, type: "SALE", amountMinor: order.totalMinor, currency: order.currency, orderId, note: `Order ${order.reference}` }],
    skipDuplicates: true,
  });
  return r.count === 1;
}

/** A refunded order takes its credit back out of the wallet that received it. Idempotent. */
export async function reverseSale(tx: Tx, orderId: string): Promise<boolean> {
  const sale = await tx.walletEntry.findFirst({ where: { orderId, type: "SALE" } });
  if (!sale) return false;
  const r = await tx.walletEntry.createMany({
    data: [{ userId: sale.userId, type: "REFUND", amountMinor: -sale.amountMinor, currency: sale.currency, orderId, note: "Order refunded" }],
    skipDuplicates: true,
  });
  return r.count === 1;
}

/** One-time catch-up for orders paid before wallets existed. Safe to run any number of times. */
export async function creditPastSales(limit = 500): Promise<number> {
  const orders = await db.order.findMany({
    where: { status: "PAID", totalMinor: { gt: 0 }, walletEntries: { none: { type: "SALE" } } },
    select: { id: true }, take: limit,
  });
  let credited = 0;
  for (const o of orders) if (await db.$transaction((tx) => creditSale(tx, o.id))) credited++;
  return credited;
}

export async function savePayoutAccount(userId: string, input: unknown) {
  const parsed = payoutAccountSchema.safeParse(input);
  if (!parsed.success) throw new WalletError(parsed.error.issues[0].message);
  await db.$transaction([
    db.payoutAccount.upsert({ where: { userId }, create: { userId, ...parsed.data }, update: parsed.data }),
    db.auditLog.create({ data: { actorId: userId, action: "wallet.payout_account_saved", entityType: "User", entityId: userId } }),
  ]);
}

/**
 * The wallet is debited the full amount immediately (that is the hold), so it cannot be requested twice. The user row is
 * locked while the balance is checked, so simultaneous requests cannot overdraw a wallet.
 */
export async function requestWithdrawal(userId: string, amountMinor: number) {
  const cfg = walletConfig();
  const user = await db.user.findUnique({ where: { id: userId }, include: { payoutAccount: true } });
  if (!user || user.role !== "ORGANIZER" || user.status !== "ACTIVE") throw new WalletError("Only organizers can withdraw.");
  if (!user.payoutAccount) throw new WalletError("Save your payout account first.");
  if (!Number.isInteger(amountMinor) || amountMinor <= 0) throw new WalletError("Enter an amount to withdraw.");
  if (amountMinor < cfg.minMinor) throw new WalletError(`The minimum withdrawal is ${formatMinor(cfg.minMinor, "NGN")}.`);
  const { fee, net } = withdrawalSplit(amountMinor, cfg.feeBps);
  const acct = user.payoutAccount;
  const alertTo = process.env.PAYMENT_ALERT_EMAIL?.trim();

  return db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${userId} FOR UPDATE`;
    const balance = await balanceOf(userId, tx);
    if (amountMinor > balance) throw new WalletError(`You can withdraw up to ${formatMinor(Math.max(balance, 0), "NGN")}.`);
    const req = await tx.withdrawalRequest.create({
      data: { userId, amountMinor, feeMinor: fee, netMinor: net, bankName: acct.bankName, accountNumber: acct.accountNumber, accountName: acct.accountName },
    });
    await tx.walletEntry.create({ data: { userId, type: "WITHDRAWAL", amountMinor: -amountMinor, withdrawalId: req.id, note: "Withdrawal requested" } });
    await tx.auditLog.create({ data: { actorId: userId, action: "wallet.withdrawal_requested", entityType: "WithdrawalRequest", entityId: req.id, metadata: { amountMinor, feeMinor: fee } } });
    if (alertTo) {
      await enqueueEmail(tx, {
        to: alertTo, template: "withdrawal-request", dedupeKey: `withdrawal-request:${req.id}`,
        payload: { organizer: user.name ?? user.email, amountMinor, feeMinor: fee, netMinor: net },
      });
    }
    return req;
  });
}

async function notifyOrganizer(tx: Tx, req: { id: string; amountMinor: number; feeMinor: number; netMinor: number; user: { email: string } }, status: string, extra: { reason?: string; reference?: string } = {}) {
  await enqueueEmail(tx, {
    to: req.user.email, template: "withdrawal-update", dedupeKey: `withdrawal-update:${req.id}:${status}`,
    payload: { status, amountMinor: req.amountMinor, feeMinor: req.feeMinor, netMinor: req.netMinor, ...extra },
  });
}

async function load(tx: Tx, id: string) {
  const req = await tx.withdrawalRequest.findUnique({ where: { id }, include: { user: { select: { email: true } } } });
  if (!req) throw new WalletError("Withdrawal request not found.");
  return req;
}

export async function approveWithdrawal(adminId: string, id: string) {
  await db.$transaction(async (tx) => {
    const req = await load(tx, id);
    const r = await tx.withdrawalRequest.updateMany({ where: { id, status: "PENDING" }, data: { status: "APPROVED", decidedById: adminId, decidedAt: new Date() } });
    if (r.count !== 1) throw new WalletError("Only pending requests can be approved.");
    await tx.auditLog.create({ data: { actorId: adminId, action: "wallet.withdrawal_approved", entityType: "WithdrawalRequest", entityId: id } });
    await notifyOrganizer(tx, req, "APPROVED");
  });
}

/** Rejecting (even after approval, if it cannot be paid) puts the full amount back in the wallet. A paid request can never be rejected. */
export async function rejectWithdrawal(adminId: string, id: string, reason: string) {
  const why = reason.trim().slice(0, 300);
  if (why.length < 3) throw new WalletError("Give the organizer a short reason.");
  await db.$transaction(async (tx) => {
    const req = await load(tx, id);
    const r = await tx.withdrawalRequest.updateMany({
      where: { id, status: { in: ["PENDING", "APPROVED"] } },
      data: { status: "REJECTED", rejectionReason: why, decidedById: adminId, decidedAt: new Date() },
    });
    if (r.count !== 1) throw new WalletError("This request can no longer be rejected.");
    await tx.walletEntry.createMany({
      data: [{ userId: req.userId, type: "WITHDRAWAL_REVERSAL", amountMinor: req.amountMinor, withdrawalId: id, note: "Withdrawal rejected" }],
      skipDuplicates: true,
    });
    await tx.auditLog.create({ data: { actorId: adminId, action: "wallet.withdrawal_rejected", entityType: "WithdrawalRequest", entityId: id, metadata: { reason: why } } });
    await notifyOrganizer(tx, req, "REJECTED", { reason: why });
  });
}

/** After the Super Admin has sent the money. Only an approved request can be marked paid. */
export async function markWithdrawalPaid(adminId: string, id: string, reference: string) {
  const ref = reference.trim().slice(0, 100);
  await db.$transaction(async (tx) => {
    const req = await load(tx, id);
    const r = await tx.withdrawalRequest.updateMany({ where: { id, status: "APPROVED" }, data: { status: "PAID", paidAt: new Date(), payoutReference: ref || null } });
    if (r.count !== 1) throw new WalletError("Approve the request before marking it paid.");
    await tx.auditLog.create({ data: { actorId: adminId, action: "wallet.withdrawal_paid", entityType: "WithdrawalRequest", entityId: id, metadata: { netMinor: req.netMinor, feeMinor: req.feeMinor } } });
    await notifyOrganizer(tx, req, "PAID", { reference: ref || undefined });
  });
}

/** What an organizer sees on their own wallet. */
export async function walletSummary(userId: string) {
  const [balance, sales, held, paid] = await Promise.all([
    balanceOf(userId),
    db.walletEntry.aggregate({ where: { userId, type: { in: ["SALE", "REFUND"] } }, _sum: { amountMinor: true } }),
    db.withdrawalRequest.aggregate({ where: { userId, status: { in: ["PENDING", "APPROVED"] } }, _sum: { amountMinor: true }, _count: true }),
    db.withdrawalRequest.aggregate({ where: { userId, status: "PAID" }, _sum: { netMinor: true, feeMinor: true, amountMinor: true } }),
  ]);
  return {
    balance, earned: sales._sum.amountMinor ?? 0,
    pending: held._sum.amountMinor ?? 0, pendingCount: held._count,
    paidNet: paid._sum.netMinor ?? 0, paidFees: paid._sum.feeMinor ?? 0, paidGross: paid._sum.amountMinor ?? 0,
  };
}

/** The Super Admin's overall wallet, computed from the ledger and the payments table. */
export async function walletOverview() {
  const [gross, credits, balances, held, paid] = await Promise.all([
    db.payment.aggregate({ where: { status: "SUCCEEDED", refundRequired: false }, _sum: { amountMinor: true } }),
    db.walletEntry.aggregate({ where: { type: { in: ["SALE", "REFUND"] } }, _sum: { amountMinor: true } }),
    db.walletEntry.groupBy({ by: ["userId"], _sum: { amountMinor: true } }),
    db.withdrawalRequest.aggregate({ where: { status: { in: ["PENDING", "APPROVED"] } }, _sum: { amountMinor: true }, _count: true }),
    db.withdrawalRequest.aggregate({ where: { status: "PAID" }, _sum: { netMinor: true, feeMinor: true, amountMinor: true } }),
  ]);
  const users = balances.length
    ? await db.user.findMany({ where: { id: { in: balances.map((b) => b.userId) } }, select: { id: true, role: true } })
    : [];
  const sum = (role: string) => balances.filter((b) => users.find((u) => u.id === b.userId)?.role === role).reduce((a, b) => a + (b._sum.amountMinor ?? 0), 0);
  const collected = gross._sum.amountMinor ?? 0;
  const credited = credits._sum.amountMinor ?? 0;
  return {
    collected, credited,
    uncredited: collected - credited, // above zero until past paid orders are credited
    owedToOrganizers: sum("ORGANIZER"),
    ticket9jaSales: sum("SUPER_ADMIN"),
    awaitingPayout: held._sum.amountMinor ?? 0, awaitingCount: held._count,
    paidOut: paid._sum.netMinor ?? 0, feesEarned: paid._sum.feeMinor ?? 0,
  };
}
