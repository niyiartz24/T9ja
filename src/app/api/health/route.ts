import { createHash, timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { describeDbError } from "@/lib/db-resilience";

export const dynamic = "force-dynamic";

const same = (a: string, b: string) => {
  const d = (s: string) => createHash("sha256").update(s).digest();
  return timingSafeEqual(d(a), d(b));
};

/** The address without the password: host, port, database name and the settings that matter. */
function describeUrl(raw: string | undefined) {
  if (!raw) return { set: false };
  try {
    const u = new URL(raw);
    return {
      set: true, host: u.hostname, port: u.port, database: u.pathname.replace(/^\//, ""), schema: u.searchParams.get("schema"),
      connection_limit: u.searchParams.get("connection_limit"), pgbouncer: u.searchParams.get("pgbouncer"),
    };
  } catch {
    return { set: true, unreadable: true };
  }
}

/**
 * Anyone can see ok / not ok (point an uptime monitor at it; the 5-minute pings also keep the site warm).
 * With ?token=<HEALTH_TOKEN> it explains WHAT is wrong, with no secrets: this is for when the server logs are not available.
 */
export async function GET(req: Request) {
  const started = Date.now();
  let error: { code: string; hint: string } | null = null;
  try {
    await db.$queryRaw`SELECT 1`;
  } catch (e) {
    error = describeDbError(e);
  }
  const ms = Date.now() - started;

  const expected = process.env.HEALTH_TOKEN;
  const given = new URL(req.url).searchParams.get("token") ?? "";
  if (!expected || !same(given, expected)) return NextResponse.json({ ok: !error }, { status: error ? 503 : 200, headers: { "Cache-Control": "no-store" } });

  let users: number | null = null;
  let tablesError: { code: string; hint: string } | null = null;
  if (!error) {
    try { users = await db.user.count(); } catch (e) { tablesError = describeDbError(e); }
  }
  const set = (n: string) => !!process.env[n];
  return NextResponse.json(
    {
      ok: !error && !tablesError,
      database: { reachable: !error, ms, error, tablesError, users, url: describeUrl(process.env.DATABASE_URL), directUrl: describeUrl(process.env.DIRECT_URL) },
      settings: {
        AUTH_SECRET: set("AUTH_SECRET"), APP_URL: process.env.APP_URL ?? null, RESEND_API_KEY: set("RESEND_API_KEY"), EMAIL_FROM: set("EMAIL_FROM"),
        PAYMENT_PROVIDERS: process.env.PAYMENT_PROVIDERS ?? process.env.PAYMENT_PROVIDER ?? null,
        PAYONUS_CONFIGURED: set("PAYONUS_CLIENT_ID") && set("PAYONUS_CLIENT_SECRET") && set("PAYONUS_BUSINESS_ID"),
        KORAPAY_CONFIGURED: set("KORAPAY_SECRET_KEY"), STORAGE_DRIVER: process.env.STORAGE_DRIVER ?? null, CRON_SECRET: set("CRON_SECRET"),
      },
      runtime: { node: process.version, region: process.env.VERCEL_REGION ?? null, vercel: !!process.env.VERCEL },
    },
    { status: error || tablesError ? 503 : 200, headers: { "Cache-Control": "no-store" } },
  );
}
