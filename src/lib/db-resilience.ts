import { Prisma } from "@prisma/client";

/**
 * Serverless functions open their own database connections, and a small pooler (Supabase session mode allows 15 in total)
 * runs out under bursts. These helpers keep one instance from taking too many and ride out brief hiccups.
 */

/** Adds safe pool settings to the database URL unless the URL already sets them. Never changes anything else. */
export function withPoolDefaults(raw: string | undefined): string | undefined {
  if (!raw) return raw;
  try {
    const url = new URL(raw);
    const pgbouncer = url.searchParams.get("pgbouncer") === "true";
    if (!url.searchParams.has("connection_limit")) url.searchParams.set("connection_limit", pgbouncer ? "5" : "3");
    if (!url.searchParams.has("pool_timeout")) url.searchParams.set("pool_timeout", "20");
    if (!url.searchParams.has("connect_timeout")) url.searchParams.set("connect_timeout", "20");
    return url.toString();
  } catch {
    return raw;
  }
}

const TRANSIENT_CODES = new Set(["P1001", "P1002", "P1008", "P1017", "P2024"]);

/** Errors that usually clear within a second or two: unreachable, timed out, connection dropped, pool or connection limit. */
export function isTransientDbError(e: unknown): boolean {
  if (e instanceof Prisma.PrismaClientKnownRequestError) return TRANSIENT_CODES.has(e.code);
  if (e instanceof Prisma.PrismaClientInitializationError) return !/authentication failed|environment variable not found|schema validation/i.test(e.message);
  if (e instanceof Prisma.PrismaClientUnknownRequestError) return /EMAXCONN|too many clients|connection (reset|terminated|closed)|timeout|timed out/i.test(e.message);
  return false;
}

/** Retries only transient failures, with a short growing delay. Used for reads, never for writes. */
export async function retryTransient<T>(
  fn: () => Promise<T>,
  opts: { retries?: number; baseMs?: number; sleep?: (ms: number) => Promise<void> } = {},
): Promise<T> {
  const retries = opts.retries ?? 2;
  const base = opts.baseMs ?? 150;
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  for (let attempt = 0; ; attempt++) {
    try {
      return await fn();
    } catch (e) {
      if (attempt >= retries || !isTransientDbError(e)) throw e;
      await sleep(base * 2 ** attempt + Math.floor(Math.random() * 50));
    }
  }
}

/** A short, safe label for an error. Contains no host, password or query text, so it can be shown to people. */
export function describeDbError(e: unknown): { code: string; hint: string } {
  const msg = e instanceof Error ? e.message : String(e);
  if (e instanceof Error && /Missing environment variable|Environment variable not found/i.test(msg)) {
    return { code: "CONFIG_MISSING", hint: "A required setting is missing on the server." };
  }
  const code =
    e instanceof Prisma.PrismaClientKnownRequestError ? e.code
    : e instanceof Prisma.PrismaClientInitializationError ? (e.errorCode ?? "INIT")
    : undefined;
  if (code === "P1000" || /authentication failed/i.test(msg)) return { code: "DB_AUTH", hint: "The database username or password is wrong." };
  if (code === "P1001" || /can't reach database server/i.test(msg)) return { code: "DB_UNREACHABLE", hint: "The database could not be reached (paused, blocked or briefly down)." };
  if (code === "P1002" || code === "P1008" || code === "P1017") return { code: "DB_TIMEOUT", hint: "The database was too slow to answer or dropped the connection." };
  if (code === "P1003") return { code: "DB_MISSING", hint: "The database name in the connection address does not exist." };
  if (code === "P2024" || /EMAXCONN|too many clients/i.test(msg)) return { code: "DB_BUSY", hint: "Too many database connections are open at once." };
  if (code === "P2021") return { code: "DB_MISSING_TABLE", hint: "A table is missing: the migrations have not been applied to this database/schema." };
  if (code === "P2022") return { code: "DB_MISSING_COLUMN", hint: "A column is missing: the latest migration has not been applied." };
  if (code) return { code: `DB_${code}`, hint: "A database error occurred." };
  return { code: "ERROR", hint: "An unexpected error occurred." };
}
