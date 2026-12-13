"use server";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireRole } from "@/lib/auth";
import { setMethodState } from "@/lib/payments/availability";
import { listProviders } from "@/lib/payments/registry";

type State = { ok: boolean; message: string } | null;

export async function saveMethod(_: State, form: FormData): Promise<State> {
  const admin = await requireRole("SUPER_ADMIN");
  const parsed = z.object({ provider: z.string().min(1).max(30), message: z.string().max(200).default("") }).safeParse(Object.fromEntries(form));
  if (!parsed.success || !listProviders().some((p) => p.name === parsed.data.provider)) return { ok: false, message: "Unknown payment method." };
  const available = form.get("available") === "on";
  try {
    await setMethodState(admin.id, parsed.data.provider, available, parsed.data.message);
  } catch (e) {
    console.error(e);
    return { ok: false, message: "Something went wrong. Please try again." };
  }
  revalidatePath("/admin/payment-methods");
  return { ok: true, message: available ? "Available to customers." : "Switched off. Customers see it greyed out with your message." };
}
