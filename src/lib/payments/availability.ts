import { db } from "@/lib/db";

/**
 * The Super Admin can mark any payment method "temporarily unavailable" with a message. Customers still see it,
 * greyed out with that message, and cannot start a payment with it. Payments already in progress are not affected.
 * Stored as one setting row, so no migration is needed.
 */
export const DEFAULT_UNAVAILABLE = "This payment method is temporarily unavailable. Please choose another method or try again later.";
const KEY = "payment-methods";

export type MethodState = { available: boolean; message: string | null };

export function parseStates(value: unknown): Record<string, MethodState> {
  const out: Record<string, MethodState> = {};
  if (!value || typeof value !== "object" || Array.isArray(value)) return out;
  for (const [name, v] of Object.entries(value as Record<string, unknown>)) {
    if (!v || typeof v !== "object") continue;
    const s = v as { available?: unknown; message?: unknown };
    out[name] = { available: s.available !== false, message: typeof s.message === "string" && s.message.trim() ? s.message.trim().slice(0, 200) : null };
  }
  return out;
}

/** If the setting cannot be read, everything stays available: a settings problem must never block sales. */
export async function getMethodStates(): Promise<Record<string, MethodState>> {
  try {
    const row = await db.platformSetting.findUnique({ where: { key: KEY } });
    return parseStates(row?.value);
  } catch (e) {
    console.error("could not read payment method availability", e);
    return {};
  }
}

export async function unavailableMessage(name: string): Promise<string | null> {
  const s = (await getMethodStates())[name];
  return s && s.available === false ? s.message ?? DEFAULT_UNAVAILABLE : null;
}

export async function setMethodState(adminId: string, name: string, available: boolean, message: string) {
  const current = await getMethodStates();
  current[name] = { available, message: available ? null : message.trim().slice(0, 200) || null };
  await db.$transaction([
    db.platformSetting.upsert({ where: { key: KEY }, create: { key: KEY, value: current }, update: { value: current } }),
    db.auditLog.create({ data: { actorId: adminId, action: available ? "payment_method.enabled" : "payment_method.disabled", entityType: "PaymentMethod", entityId: name, metadata: { message: current[name].message } } }),
  ]);
}