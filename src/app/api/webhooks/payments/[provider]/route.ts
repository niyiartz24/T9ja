import { NextResponse, after } from "next/server";
import { db } from "@/lib/db";
import { consume } from "@/lib/rate-limit-core";
import { processOutbox } from "@/lib/outbox";
import { PaymentConfigError } from "@/lib/payments/registry";
import { WebhookAuthError, processWebhook } from "@/lib/payments/service";

export const dynamic = "force-dynamic";

export async function POST(req: Request, { params }: { params: Promise<{ provider: string }> }) {
  const { provider } = await params;
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0].trim() || "unknown";
  if (!(await consume(`webhook:${ip}`, 300, 60).catch(() => true))) return NextResponse.json({ error: "Too many requests" }, { status: 429 });
  const raw = await req.text(); // the signature is computed over the raw body, so read it untouched
  if (raw.length > 100_000) return NextResponse.json({ error: "Payload too large" }, { status: 413 });
  try {
    const result = await processWebhook(provider, raw, req.headers);
    after(() => processOutbox(5).catch((e) => console.error("outbox", e)));
    return NextResponse.json({ ok: true, ...result });
  } catch (e) {
    if (e instanceof WebhookAuthError) {
      const value = { provider, at: new Date().toISOString(), keySet: !!(provider === "payonus" ? process.env.PAYONUS_WEBHOOK_KEY : process.env.KORAPAY_SECRET_KEY || process.env.BUDPAY_SECRET_KEY) };
      await db.platformSetting.upsert({ where: { key: "webhook:reject" }, create: { key: "webhook:reject", value }, update: { value } }).catch(() => {});
      return NextResponse.json({ error: "Invalid signature" }, { status: 401 });
    }
    if (e instanceof PaymentConfigError) return NextResponse.json({ error: "Not found" }, { status: 404 });
    console.error("webhook processing failed", e);
    return NextResponse.json({ error: "Processing error" }, { status: 500 }); // 5xx makes the gateway retry
  }
}
