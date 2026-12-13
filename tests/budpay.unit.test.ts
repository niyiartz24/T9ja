import { afterEach, describe, expect, it, vi } from "vitest";
import { budpayProvider, mapBudStatus } from "@/lib/payments/budpay";
import { enabledProviderNames } from "@/lib/payments/registry";
import { parseStates } from "@/lib/payments/availability";

afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const input = { paymentReference: "P9-abc", orderReference: "T9-ABCDEFGHJK", amountMinor: 250050, currency: "NGN", buyerName: "Ada", buyerEmail: "ada@example.com", callbackUrl: "https://t9.example/orders/T9-ABCDEFGHJK" };

describe("starting a BudPay payment", () => {
  it("sends our reference and the naira amount, and returns BudPay's checkout link", async () => {
    vi.stubEnv("BUDPAY_SECRET_KEY", "sk_test_x");
    const f = vi.fn().mockResolvedValue(json({ status: true, data: { authorization_url: "https://checkout.budpay.com/abc", reference: "P9-abc" } }));
    vi.stubGlobal("fetch", f);
    expect((await budpayProvider.initialize(input)).authorizationUrl).toBe("https://checkout.budpay.com/abc");
    const [url, init] = f.mock.calls[0];
    expect(url).toBe("https://api.budpay.com/api/v2/transaction/initialize");
    expect(init.headers.Authorization).toBe("Bearer sk_test_x");
    expect(JSON.parse(init.body)).toMatchObject({ email: "ada@example.com", amount: "2500.5", currency: "NGN", reference: "P9-abc", callback: input.callbackUrl });
  });
  it("refuses a checkout link that is not on budpay.com and surfaces BudPay errors", async () => {
    vi.stubEnv("BUDPAY_SECRET_KEY", "sk_test_x");
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(json({ status: true, data: { authorization_url: "https://evil.example.com/x" } })));
    await expect(budpayProvider.initialize(input)).rejects.toThrow(/unexpected checkout address/);
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(json({ status: false, message: "Invalid key" }, 401)));
    await expect(budpayProvider.initialize(input)).rejects.toThrow(/HTTP 401.*Invalid key/);
  });
});

describe("verifying a BudPay payment", () => {
  it("reports success with the ticket price, preferring requested_amount over the amount with fees", async () => {
    vi.stubEnv("BUDPAY_SECRET_KEY", "sk_test_x");
    const f = vi.fn().mockResolvedValue(json({ status: true, data: { status: "success", amount: "2575", requested_amount: "2500.50", currency: "NGN", reference: "P9-abc" } }));
    vi.stubGlobal("fetch", f);
    expect(await budpayProvider.verify("P9-abc")).toEqual({ status: "success", amountMinor: 250050, currency: "NGN", reference: "P9-abc" });
    expect(f.mock.calls[0][0]).toBe("https://api.budpay.com/api/v2/transaction/verify/P9-abc");
  });
  it("falls back to amount, and keeps everything that is not success pending", async () => {
    vi.stubEnv("BUDPAY_SECRET_KEY", "sk_test_x");
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(json({ data: { status: "success", amount: "5000", currency: "NGN" } })));
    expect((await budpayProvider.verify("P9-abc")).amountMinor).toBe(500000);
    for (const status of ["failed", "pending", "abandoned"]) {
      vi.stubGlobal("fetch", vi.fn().mockResolvedValue(json({ data: { status, amount: "5000", currency: "NGN" } })));
      expect((await budpayProvider.verify("P9-abc")).status).toBe("pending");
    }
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(json({}, 404)));
    expect((await budpayProvider.verify("P9-abc")).status).toBe("pending");
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(json({}, 500)));
    await expect(budpayProvider.verify("P9-abc")).rejects.toThrow(/HTTP 500/);
  });
  it("maps statuses", () => {
    expect(mapBudStatus("success")).toBe("success");
    expect(mapBudStatus("SUCCESS")).toBe("success");
    for (const s of ["failed", "pending", "", null, undefined]) expect(mapBudStatus(s as string)).toBe("pending");
  });
});

describe("BudPay webhook (a nudge, never a confirmation)", () => {
  const body = (over: object = {}) => JSON.stringify({ notify: "transaction", notifyType: "successful", data: { reference: "P9-abc", status: "success", ...over } });
  it("accepts well-formed bodies and rejects garbage", () => {
    expect(budpayProvider.validateWebhook(body(), new Headers())).toBe(true);
    expect(budpayProvider.validateWebhook("not json", new Headers())).toBe(false);
    expect(budpayProvider.validateWebhook(JSON.stringify({ data: {} }), new Headers())).toBe(false);
  });
  it("maps a successful transaction and ignores everything else", () => {
    expect(budpayProvider.parseWebhook(body())).toEqual({ eventId: "transaction:P9-abc:successful:success", type: "payment.succeeded", reference: "P9-abc" });
    expect(budpayProvider.parseWebhook(body({ status: "failed" }))?.type).toBe("other");
    expect(budpayProvider.parseWebhook(JSON.stringify({ notify: "payout", notifyType: "successful", data: { reference: "x", status: "success" } }))?.type).toBe("other");
    expect(budpayProvider.parseWebhook("nope")).toBeNull();
    expect(budpayProvider.parseWebhook(JSON.stringify({ notify: "transaction", data: {} }))).toBeNull();
  });
});

describe("offering BudPay and the admin switches", () => {
  it("is offered only when its key is set, in the order chosen", () => {
    vi.stubEnv("PAYMENT_PROVIDERS", "payonus,korapay,budpay,manual");
    expect(enabledProviderNames()).toEqual(["manual"]);
    vi.stubEnv("BUDPAY_SECRET_KEY", "sk_test_x");
    expect(enabledProviderNames()).toEqual(["budpay", "manual"]);
    vi.stubEnv("KORAPAY_SECRET_KEY", "sk_test_y");
    expect(enabledProviderNames()).toEqual(["korapay", "budpay", "manual"]);
  });
  it("reads saved availability safely", () => {
    expect(parseStates(null)).toEqual({});
    expect(parseStates([1, 2])).toEqual({});
    expect(parseStates({ budpay: { available: false, message: "  Down for maintenance  " }, korapay: { available: true }, junk: 5 })).toEqual({
      budpay: { available: false, message: "Down for maintenance" },
      korapay: { available: true, message: null },
    });
    expect(parseStates({ x: { available: false, message: "a".repeat(500) } }).x.message).toHaveLength(200);
    expect(parseStates({ x: {} }).x.available).toBe(true); // anything unclear stays available
  });
});
