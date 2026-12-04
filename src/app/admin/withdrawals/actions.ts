"use server";
import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { z } from "zod";
import { requireRole } from "@/lib/auth";
import { processOutbox } from "@/lib/outbox";
import { WalletError, approveWithdrawal, markWithdrawalPaid, rejectWithdrawal } from "@/lib/wallet-service";

type State = { ok: boolean; message: string } | null;

async function run(fn: (adminId: string) => Promise<void>, success: string): Promise<State> {
  const admin = await requireRole("SUPER_ADMIN");
  try {
    await fn(admin.id);
  } catch (e) {
    if (e instanceof WalletError) return { ok: false, message: e.message };
    console.error(e);
    return { ok: false, message: "Something went wrong. Please try again." };
  }
  after(() => processOutbox(3).catch((e) => console.error("outbox", e)));
  revalidatePath("/admin/withdrawals");
  revalidatePath("/admin/wallets");
  return { ok: true, message: success };
}

const idOf = (form: FormData) => z.string().min(1).safeParse(form.get("id"));

export async function approve(_: State, form: FormData): Promise<State> {
  const id = idOf(form);
  if (!id.success) return { ok: false, message: "Invalid request." };
  return run((admin) => approveWithdrawal(admin, id.data), "Approved. The organizer was notified.");
}

export async function reject(_: State, form: FormData): Promise<State> {
  const id = idOf(form);
  if (!id.success) return { ok: false, message: "Invalid request." };
  return run((admin) => rejectWithdrawal(admin, id.data, String(form.get("reason") ?? "")), "Rejected. The amount is back in the organizer's wallet.");
}

export async function markPaid(_: State, form: FormData): Promise<State> {
  const id = idOf(form);
  if (!id.success) return { ok: false, message: "Invalid request." };
  return run((admin) => markWithdrawalPaid(admin, id.data, String(form.get("reference") ?? "")), "Marked as paid. The organizer was notified.");
}
