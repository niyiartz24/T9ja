import { afterEach, describe, expect, it, vi } from "vitest";
import { payoutAccountSchema, walletConfig, withdrawalSplit } from "@/lib/wallet";

afterEach(() => vi.unstubAllEnvs());

describe("withdrawal fee", () => {
  it("keeps 2.5% and pays the rest", () => {
    expect(withdrawalSplit(1_000_000, 250)).toEqual({ fee: 25_000, net: 975_000 });
    expect(withdrawalSplit(100_000, 250)).toEqual({ fee: 2_500, net: 97_500 });
  });
  it("rounds to whole kobo and never loses a kobo", () => {
    expect(withdrawalSplit(10_001, 250)).toEqual({ fee: 250, net: 9_751 });
    expect(withdrawalSplit(10_020, 250)).toEqual({ fee: 251, net: 9_769 });
    for (const amount of [1, 99, 100_000, 123_457, 9_999_999]) {
      const { fee, net } = withdrawalSplit(amount, 250);
      expect(fee + net).toBe(amount);
      expect(Number.isInteger(fee) && Number.isInteger(net)).toBe(true);
    }
  });
  it("supports a different rate or none", () => {
    expect(withdrawalSplit(200_000, 0)).toEqual({ fee: 0, net: 200_000 });
    expect(withdrawalSplit(200_000, 500)).toEqual({ fee: 10_000, net: 190_000 });
  });
});

describe("wallet settings", () => {
  it("defaults to a 2.5% fee and a 1,000 naira minimum", () => {
    expect(walletConfig()).toEqual({ feeBps: 250, minMinor: 100_000 });
  });
  it("accepts overrides and ignores blanks and junk", () => {
    vi.stubEnv("WITHDRAWAL_FEE_BPS", "300");
    vi.stubEnv("WITHDRAWAL_MIN_NAIRA", "2500");
    expect(walletConfig()).toEqual({ feeBps: 300, minMinor: 250_000 });
    vi.stubEnv("WITHDRAWAL_FEE_BPS", "");
    vi.stubEnv("WITHDRAWAL_MIN_NAIRA", "  ");
    expect(walletConfig()).toEqual({ feeBps: 250, minMinor: 100_000 });
    vi.stubEnv("WITHDRAWAL_FEE_BPS", "abc");
    expect(walletConfig().feeBps).toBe(250);
    vi.stubEnv("WITHDRAWAL_FEE_BPS", "6000"); // an absurd rate is refused
    expect(walletConfig().feeBps).toBe(250);
    vi.stubEnv("WITHDRAWAL_MIN_NAIRA", "-5");
    expect(walletConfig().minMinor).toBe(100_000);
  });
});

describe("payout account", () => {
  const ok = { bankName: " VFD MFB ", accountNumber: "1048926078", accountName: " Ada Okoro " };
  it("accepts a normal account and trims it", () => {
    expect(payoutAccountSchema.parse(ok)).toEqual({ bankName: "VFD MFB", accountNumber: "1048926078", accountName: "Ada Okoro" });
  });
  it("rejects bad account numbers and missing names", () => {
    expect(payoutAccountSchema.safeParse({ ...ok, accountNumber: "123456789" }).success).toBe(false);
    expect(payoutAccountSchema.safeParse({ ...ok, accountNumber: "12345678901" }).success).toBe(false);
    expect(payoutAccountSchema.safeParse({ ...ok, accountNumber: "10489260AB" }).success).toBe(false);
    expect(payoutAccountSchema.safeParse({ ...ok, bankName: "" }).success).toBe(false);
    expect(payoutAccountSchema.safeParse({ ...ok, accountName: "A" }).success).toBe(false);
  });
});
