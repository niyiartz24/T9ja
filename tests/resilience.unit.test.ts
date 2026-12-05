import { Prisma } from "@prisma/client";
import { describe, expect, it, vi } from "vitest";
import { describeDbError, isTransientDbError, retryTransient, withPoolDefaults } from "@/lib/db-resilience";
import { reviveDates } from "@/lib/revive";

const known = (code: string) => new Prisma.PrismaClientKnownRequestError("boom", { code, clientVersion: "6" });
const init = (message: string, errorCode?: string) => new Prisma.PrismaClientInitializationError(message, "6", errorCode);
const unknown = (message: string) => new Prisma.PrismaClientUnknownRequestError(message, { clientVersion: "6" });

describe("withPoolDefaults", () => {
  it("adds pool settings without touching the rest of the address", () => {
    const u = new URL(withPoolDefaults("postgresql://user:p%40ss@host.example:5432/postgres?schema=ticket9ja")!);
    expect(u.searchParams.get("schema")).toBe("ticket9ja");
    expect(u.searchParams.get("connection_limit")).toBe("3");
    expect(u.searchParams.get("pool_timeout")).toBe("20");
    expect(u.searchParams.get("connect_timeout")).toBe("20");
    expect(u.username).toBe("user");
    expect(u.password).toBe("p%40ss");
  });
  it("keeps settings already in the address and allows more connections behind a transaction pooler", () => {
    const own = new URL(withPoolDefaults("postgresql://u:p@h:5432/postgres?connection_limit=7&pool_timeout=5")!);
    expect(own.searchParams.get("connection_limit")).toBe("7");
    expect(own.searchParams.get("pool_timeout")).toBe("5");
    expect(new URL(withPoolDefaults("postgresql://u:p@h:6543/postgres?pgbouncer=true")!).searchParams.get("connection_limit")).toBe("5");
  });
  it("passes through a missing or unreadable address", () => {
    expect(withPoolDefaults(undefined)).toBeUndefined();
    expect(withPoolDefaults("not a url")).toBe("not a url");
  });
});

describe("transient errors", () => {
  it("recognises brief connection problems", () => {
    for (const code of ["P1001", "P1002", "P1008", "P1017", "P2024"]) expect(isTransientDbError(known(code))).toBe(true);
    expect(isTransientDbError(init("Can't reach database server at host:5432", "P1001"))).toBe(true);
    expect(isTransientDbError(unknown("FATAL: (EMAXCONNSESSION) max clients reached"))).toBe(true);
    expect(isTransientDbError(unknown("Error: too many clients already"))).toBe(true);
  });
  it("never treats real mistakes as transient", () => {
    expect(isTransientDbError(known("P2002"))).toBe(false); // unique violation
    expect(isTransientDbError(known("P2025"))).toBe(false);
    expect(isTransientDbError(init("Authentication failed against database server", "P1000"))).toBe(false);
    expect(isTransientDbError(new Error("anything else"))).toBe(false);
  });
});

describe("retryTransient", () => {
  const sleep = vi.fn().mockResolvedValue(undefined);
  it("retries a brief failure and returns the result", async () => {
    const fn = vi.fn().mockRejectedValueOnce(known("P1001")).mockRejectedValueOnce(known("P2024")).mockResolvedValue("ok");
    expect(await retryTransient(fn, { sleep })).toBe("ok");
    expect(fn).toHaveBeenCalledTimes(3);
  });
  it("gives up after the retries and throws the last error", async () => {
    const fn = vi.fn().mockRejectedValue(known("P1001"));
    await expect(retryTransient(fn, { retries: 2, sleep })).rejects.toMatchObject({ code: "P1001" });
    expect(fn).toHaveBeenCalledTimes(3);
  });
  it("does not retry real errors", async () => {
    const fn = vi.fn().mockRejectedValue(known("P2002"));
    await expect(retryTransient(fn, { sleep })).rejects.toMatchObject({ code: "P2002" });
    expect(fn).toHaveBeenCalledTimes(1);
  });
});

describe("describeDbError", () => {
  it("gives a short code and never leaks the raw message", () => {
    const secretish = "postgresql://user:SuperSecret@aws-0-eu-west-1.pooler.supabase.com:5432/postgres";
    for (const [err, code] of [
      [init(`Can't reach database server at ${secretish}`, "P1001"), "DB_UNREACHABLE"],
      [init("Authentication failed against database server", "P1000"), "DB_AUTH"],
      [known("P1003"), "DB_MISSING"],
      [known("P2021"), "DB_MISSING_TABLE"],
      [known("P2022"), "DB_MISSING_COLUMN"],
      [known("P2024"), "DB_BUSY"],
      [unknown("FATAL: (EMAXCONNSESSION) max clients reached"), "DB_BUSY"],
      [known("P1008"), "DB_TIMEOUT"],
      [new Error("Missing environment variable DATABASE_URL"), "CONFIG_MISSING"],
      [new Error("who knows"), "ERROR"],
    ] as const) {
      const d = describeDbError(err);
      expect(d.code).toBe(code);
      expect(JSON.stringify(d)).not.toMatch(/SuperSecret|supabase|postgresql:/i);
    }
  });
});

describe("reviveDates", () => {
  it("turns ...At text back into Dates at any depth and leaves everything else alone", () => {
    const iso = "2026-12-01T18:00:00.000Z";
    const out = reviveDates({ title: "Jazz", startsAt: iso, note: iso, ticketTypes: [{ name: "VIP", salesOpenAt: iso, salesCloseAt: null }] });
    expect(out.startsAt).toBeInstanceOf(Date);
    expect((out.startsAt as unknown as Date).toISOString()).toBe(iso);
    expect(out.note).toBe(iso); // not a date field
    expect(out.ticketTypes[0].salesOpenAt).toBeInstanceOf(Date);
    expect(out.ticketTypes[0].salesCloseAt).toBeNull();
    expect(out.title).toBe("Jazz");
  });
  it("does not choke on text that is not a date", () => {
    expect(reviveDates({ createdAt: "not a date" }).createdAt).toBe("not a date");
  });
});
