"use client";
import { useEffect } from "react";
import { Button } from "@/components/ui/button";

export default function ErrorPage({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    // Most failures here are brief database hiccups. Try once more by ourselves (at most once every 15 seconds).
    const last = Number(sessionStorage.getItem("t9-auto-retry") ?? 0);
    if (Date.now() - last > 15_000) {
      sessionStorage.setItem("t9-auto-retry", String(Date.now()));
      const t = setTimeout(reset, 2500);
      return () => clearTimeout(t);
    }
  }, [error, reset]);
  return (
    <main className="mx-auto flex min-h-[60vh] max-w-md flex-col items-center justify-center gap-4 px-6 text-center">
      <h1 className="text-xl font-semibold">Something went wrong</h1>
      <p className="text-sm text-muted-foreground">This is usually temporary. We are trying again. If it does not clear, tap the button.</p>
      <Button onClick={reset}>Try again</Button>
      {error.digest && <p className="text-xs text-muted-foreground">Reference: {error.digest}</p>}
    </main>
  );
}
