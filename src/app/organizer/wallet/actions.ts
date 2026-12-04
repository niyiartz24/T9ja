"use server";
import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { requireRole } from "@/lib/auth";
import { parseMajorToMinor } from "@/lib/money";
import { processOutbox } from "@/lib/outbox";
import { consume } from "@/lib/rate-limit-core";
import { WalletError, requestWithdrawal, savePayoutAccount } from "@/lib/wallet-service";

type State = { ok: boolean; message: string } | null;

const fail = (e: unknown): State => {
  if (e instanceof WalletError) return { ok: false, message: e.message };
  console.error(e);
  return { ok: false, message: "Something went wrong. Please try again." };
};

export async function savePayout(_: State, form: FormData): Promise<State> {
  const user = await requireRole("ORGANIZER");
  try {
    await savePayoutAccount(user.id, Object.fromEntries(form));
  } catch (e) {
    return fail(e);
  }
  revalidatePath("/organizer/wallet");
  return { ok: true, message: "Payout account saved." };
}

export async function withdraw(_: State, form: FormData): Promise<State> {
  const user = await requireRole("ORGANIZER");
  const minor = parseMajorToMinor(String(form.get("amount") ?? ""));
  if (minor === null || minor <= 0) return { ok: false, message: "Enter the amount, like 5000 or 5000.50." };
  if (!(await consume(`withdraw:${user.id}`, 10, 600).catch(() => true))) return { ok: false, message: "Too many requests. Please wait a few minutes." };
  try {
    await requestWithdrawal(user.id, minor);
  } catch (e) {
    return fail(e);
  }
  after(() => processOutbox(3).catch((e) => console.error("outbox", e)));
  revalidatePath("/organizer/wallet");
  return { ok: true, message: "Withdrawal requested. You will be emailed when it is approved and when it is paid." };
}
