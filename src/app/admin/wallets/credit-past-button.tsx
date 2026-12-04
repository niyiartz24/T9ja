"use client";
import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import { creditPast } from "./actions";

export function CreditPastButton() {
  const [state, action, pending] = useActionState(async () => creditPast(), null);
  return (
    <form action={action} className="space-y-1">
      <Button size="sm" variant="outline" disabled={pending}>{pending ? "Working..." : "Credit past paid orders"}</Button>
      {state && <p role="status" className={state.ok ? "text-xs" : "text-xs text-destructive"}>{state.message}</p>}
    </form>
  );
}
