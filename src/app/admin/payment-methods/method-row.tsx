"use client";
import { useActionState, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { saveMethod } from "./actions";

export function MethodRow({ name, available, message, configured }: { name: string; available: boolean; message: string; configured: boolean }) {
  const [state, action, pending] = useActionState(saveMethod, null);
  const [on, setOn] = useState(available);
  return (
    <form action={action} className="space-y-3">
      <input type="hidden" name="provider" value={name} />
      <label className="flex items-center gap-2 text-sm font-medium">
        <input type="checkbox" name="available" checked={on} onChange={(e) => setOn(e.target.checked)} disabled={!configured} />
        Available to customers
      </label>
      {!on && (
        <Input name="message" defaultValue={message} maxLength={200} aria-label="Message customers see" placeholder="Message customers see (optional). Default: temporarily unavailable." />
      )}
      <Button size="sm" disabled={pending || !configured}>{pending ? "Saving..." : "Save"}</Button>
      {state && <p role="status" className={state.ok ? "text-xs" : "text-xs text-destructive"}>{state.message}</p>}
    </form>
  );
}
