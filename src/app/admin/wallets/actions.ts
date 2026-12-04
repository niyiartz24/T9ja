"use server";
import { revalidatePath } from "next/cache";
import { requireRole } from "@/lib/auth";
import { creditPastSales } from "@/lib/wallet-service";

export async function creditPast(): Promise<{ ok: boolean; message: string } | null> {
  const admin = await requireRole("SUPER_ADMIN");
  try {
    const n = await creditPastSales();
    await (await import("@/lib/db")).db.auditLog.create({ data: { actorId: admin.id, action: "wallet.credit_past_sales", entityType: "User", entityId: admin.id, metadata: { credited: n } } });
    revalidatePath("/admin/wallets");
    return { ok: true, message: n === 0 ? "Nothing to credit. Every paid order already has its wallet credit." : `Credited ${n} past paid order(s).` };
  } catch (e) {
    console.error(e);
    return { ok: false, message: "Something went wrong. Please try again." };
  }
}
