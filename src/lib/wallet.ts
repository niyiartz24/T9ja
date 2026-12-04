import { z } from "zod";

export const DEFAULT_FEE_BPS = 250; // 2.5% kept by Ticket9ja on every withdrawal

/** Withdrawal fee and minimum. Override with WITHDRAWAL_FEE_BPS (250 = 2.5%) and WITHDRAWAL_MIN_NAIRA. */
export function walletConfig() {
  const rawFee = process.env.WITHDRAWAL_FEE_BPS?.trim();
  const rawMin = process.env.WITHDRAWAL_MIN_NAIRA?.trim();
  const fee = rawFee ? Number(rawFee) : DEFAULT_FEE_BPS;
  const min = rawMin ? Number(rawMin) : 1000;
  return {
    feeBps: Number.isInteger(fee) && fee >= 0 && fee <= 5000 ? fee : DEFAULT_FEE_BPS,
    minMinor: Number.isFinite(min) && min >= 0 ? Math.round(min * 100) : 100_000,
  };
}

/** The wallet is debited the full amount; Ticket9ja keeps the fee and the organizer is paid the rest. Integer kobo throughout. */
export function withdrawalSplit(amountMinor: number, feeBps: number) {
  const fee = Math.round((amountMinor * feeBps) / 10000);
  return { fee, net: amountMinor - fee };
}

export const payoutAccountSchema = z.object({
  bankName: z.string().trim().min(2, "Enter the bank name").max(60),
  accountNumber: z.string().trim().regex(/^\d{10}$/, "Account number must be 10 digits"),
  accountName: z.string().trim().min(2, "Enter the account name").max(100),
});

export const ENTRY_LABEL: Record<string, string> = {
  SALE: "Ticket sale",
  REFUND: "Refund",
  WITHDRAWAL: "Withdrawal requested",
  WITHDRAWAL_REVERSAL: "Withdrawal returned",
};
