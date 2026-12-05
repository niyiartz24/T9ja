"use client";
import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import { checkAllPayments, checkPayment } from "./gateway-actions";

export function CheckOne({ paymentId }: { paymentId: string }) {
  const [state, action, pending] = useActionState(checkPayment, null);
  return (
    <form action={action} className="space-y-1">
      <input type="hidden" name="paymentId" value={paymentId} />
      <Button size="sm" variant="outline" disabled={pending}>{pending ? "Checking..." : "Check now"}</Button>
      {state && <p role="status" className={state.ok ? "max-w-xs text-xs" : "max-w-xs text-xs text-destructive"}>{state.message}</p>}
    </form>
  );
}

export function CheckAll() {
  const [state, action, pending] = useActionState(async () => checkAllPayments(), null);
  return (
    <form action={action} className="space-y-1">
      <Button size="sm" disabled={pending}>{pending ? "Checking..." : "Check all with the gateway"}</Button>
      {state && <p role="status" className={state.ok ? "text-xs" : "text-xs text-destructive"}>{state.message}</p>}
    </form>
  );
}
