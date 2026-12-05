import { createHash, timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { processOutbox } from "@/lib/outbox";
import { reconcileOpenPayments } from "@/lib/payments/reconcile";

export const dynamic = "force-dynamic";

/** Call every 2 to 5 minutes (any free cron/uptime service) with the header  Authorization: Bearer <CRON_SECRET>. */
export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return NextResponse.json({ error: "Not configured" }, { status: 503 });
  const digest = (s: string) => createHash("sha256").update(s).digest();
  if (!timingSafeEqual(digest(req.headers.get("authorization") ?? ""), digest(`Bearer ${secret}`))) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const result = await reconcileOpenPayments({ limit: 40 });
  await processOutbox(25).catch((e) => console.error("outbox", e));
  return NextResponse.json(result);
}
