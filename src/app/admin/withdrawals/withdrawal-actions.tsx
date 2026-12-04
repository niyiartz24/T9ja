"use client";
import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { approve, markPaid, reject } from "./actions";

export function WithdrawalActions({ id, status }: { id: string; status: "PENDING" | "APPROVED" }) {
  const [approved, approveAction, approving] = useActionState(approve, null);
  const [rejected, rejectAction, rejecting] = useActionState(reject, null);
  const [paid, paidAction, paying] = useActionState(markPaid, null);
  const busy = approving || rejecting || paying;
  const state = paid ?? rejected ?? approved;
  return (
    <div className="space-y-2">
      {status === "PENDING" && (
        <form action={approveAction}>
          <input type="hidden" name="id" value={id} />
          <Button size="sm" disabled={busy}>{approving ? "Approving..." : "Approve"}</Button>
        </form>
      )}
      {status === "APPROVED" && (
        <form action={paidAction} className="flex items-center gap-2">
          <input type="hidden" name="id" value={id} />
          <Input name="reference" placeholder="Transfer reference (optional)" aria-label="Transfer reference" className="h-8 w-48" />
          <Button size="sm" disabled={busy} onClick={(e) => { if (!window.confirm("Confirm you have already sent this money to the organizer?")) e.preventDefault(); }}>{paying ? "Saving..." : "Mark as paid"}</Button>
        </form>
      )}
      <form action={rejectAction} className="flex items-center gap-2">
        <input type="hidden" name="id" value={id} />
        <Input name="reason" placeholder="Reason for rejecting" aria-label="Reason for rejecting" className="h-8 w-48" required />
        <Button size="sm" variant="outline" disabled={busy}>{rejecting ? "..." : "Reject"}</Button>
      </form>
      {state && <p role="status" className={state.ok ? "text-xs" : "text-xs text-destructive"}>{state.message}</p>}
    </div>
  );
}
