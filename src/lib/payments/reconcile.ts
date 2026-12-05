import { db } from "@/lib/db";
import { finalizePayment } from "./service";

/**
 * Re-checks gateway payments that are still open, by asking the gateway itself. This is the safety net behind webhooks:
 * a webhook that never arrives (wrong URL, wrong key, a blip) no longer leaves a paid order stuck on "pending".
 * Safe to run as often as you like: finalizePayment is idempotent.
 */
export async function reconcileOpenPayments(opts: { limit?: number } = {}) {
  const open = await db.payment.findMany({
    where: {
      provider: { not: "manual" }, // manual transfers wait for the Super Admin
      status: { in: ["PENDING", "INITIATED"] },
      createdAt: { gt: new Date(Date.now() - 3 * 24 * 3600_000) },
      order: { status: { in: ["PENDING", "EXPIRED"] } }, // expired orders too: a late payment is still honoured when stock allows
    },
    orderBy: { createdAt: "asc" }, take: opts.limit ?? 25, select: { id: true, provider: true },
  });
  let issued = 0;
  const errors: string[] = [];
  for (const p of open) {
    try {
      if ((await finalizePayment(p.id)) === "issued") issued++;
    } catch (e) {
      errors.push(`${p.provider}: ${(e instanceof Error ? e.message : String(e)).slice(0, 200)}`);
    }
  }
  return { checked: open.length, issued, errors };
}
