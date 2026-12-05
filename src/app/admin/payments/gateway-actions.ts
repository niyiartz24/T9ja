"use server";
import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { z } from "zod";
import { requireRole } from "@/lib/auth";
import { processOutbox } from "@/lib/outbox";
import { reconcileOpenPayments } from "@/lib/payments/reconcile";
import { finalizePayment, type Outcome } from "@/lib/payments/service";

type State = { ok: boolean; message: string } | null;

const TEXT: Record<Outcome, { ok: boolean; message: string }> = {
  issued: { ok: true, message: "Payment confirmed. Tickets issued and emailed." },
  already: { ok: true, message: "Already handled." },
  pending: { ok: false, message: "The gateway says it has not received this payment yet." },
  failed: { ok: false, message: "The gateway reports this payment as failed." },
  review: { ok: false, message: "The gateway received a different amount than expected. It was sent to review." },
  refund_required: { ok: false, message: "Confirmed, but the order could not be fulfilled (already paid, cancelled or stock gone). A refund is needed." },
};

/** Asks the gateway right now. Shows the gateway's own error text if the check itself fails, so the cause is visible without server logs. */
export async function checkPayment(_: State, form: FormData): Promise<State> {
  await requireRole("SUPER_ADMIN");
  const id = z.string().min(1).safeParse(form.get("paymentId"));
  if (!id.success) return { ok: false, message: "Invalid payment." };
  try {
    const outcome = await finalizePayment(id.data);
    after(() => processOutbox(5).catch((e) => console.error("outbox", e)));
    revalidatePath("/admin/payments");
    revalidatePath("/admin/orders");
    return TEXT[outcome];
  } catch (e) {
    return { ok: false, message: `The check failed: ${(e instanceof Error ? e.message : "unknown error").slice(0, 300)}` };
  }
}

export async function checkAllPayments(): Promise<State> {
  await requireRole("SUPER_ADMIN");
  const r = await reconcileOpenPayments({ limit: 40 });
  after(() => processOutbox(10).catch((e) => console.error("outbox", e)));
  revalidatePath("/admin/payments");
  revalidatePath("/admin/orders");
  if (r.errors.length) return { ok: false, message: `Checked ${r.checked}, confirmed ${r.issued}. Problems: ${r.errors.slice(0, 2).join(" | ")}` };
  return { ok: true, message: r.checked === 0 ? "Nothing is waiting." : `Checked ${r.checked}, confirmed ${r.issued}.` };
}
