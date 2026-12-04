"use client";
import { useActionState, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { formatMoney, parseMajorToMinor } from "@/lib/money";
import { withdrawalSplit } from "@/lib/wallet";
import { savePayout, withdraw } from "./actions";

export function PayoutForm({ account }: { account: { bankName: string; accountNumber: string; accountName: string } | null }) {
  const [state, action, pending] = useActionState(savePayout, null);
  return (
    <form action={action} className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-3">
        <div className="space-y-2"><Label htmlFor="bankName">Bank</Label><Input id="bankName" name="bankName" defaultValue={account?.bankName} required /></div>
        <div className="space-y-2"><Label htmlFor="accountNumber">Account number</Label><Input id="accountNumber" name="accountNumber" inputMode="numeric" maxLength={10} defaultValue={account?.accountNumber} required /></div>
        <div className="space-y-2"><Label htmlFor="accountName">Account name</Label><Input id="accountName" name="accountName" defaultValue={account?.accountName} required /></div>
      </div>
      <Button type="submit" variant={account ? "outline" : "default"} disabled={pending}>{pending ? "Saving..." : account ? "Update payout account" : "Save payout account"}</Button>
      {state && <p role="status" className={state.ok ? "text-sm" : "text-sm text-destructive"}>{state.message}</p>}
    </form>
  );
}

export function WithdrawForm({ balanceMinor, feeBps, minMinor, hasAccount }: { balanceMinor: number; feeBps: number; minMinor: number; hasAccount: boolean }) {
  const [state, action, pending] = useActionState(withdraw, null);
  const [text, setText] = useState("");
  const minor = parseMajorToMinor(text);
  const split = minor && minor > 0 ? withdrawalSplit(minor, feeBps) : null;
  return (
    <form action={action} className="space-y-3">
      <div className="space-y-2">
        <Label htmlFor="amount">Amount to withdraw (NGN)</Label>
        <Input id="amount" name="amount" inputMode="decimal" value={text} onChange={(e) => setText(e.target.value)} placeholder="5000" disabled={!hasAccount} required />
      </div>
      {split && (
        <p className="text-sm text-muted-foreground" aria-live="polite">
          A {feeBps / 100}% fee of {formatMoney(split.fee, "NGN")} applies. You will receive <span className="font-semibold text-foreground">{formatMoney(split.net, "NGN")}</span>.
        </p>
      )}
      {!hasAccount && <p className="text-sm text-muted-foreground">Save your payout account first.</p>}
      <p className="text-xs text-muted-foreground">Minimum {formatMoney(minMinor, "NGN")}. Up to {formatMoney(Math.max(balanceMinor, 0), "NGN")} is available.</p>
      <Button type="submit" disabled={pending || !hasAccount}>{pending ? "Requesting..." : "Request withdrawal"}</Button>
      {state && <p role="status" className={state.ok ? "text-sm" : "text-sm text-destructive"}>{state.message}</p>}
    </form>
  );
}
