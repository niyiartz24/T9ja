"use client";

export default function GlobalError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <html lang="en">
      <body style={{ fontFamily: "system-ui, sans-serif", display: "flex", minHeight: "100vh", alignItems: "center", justifyContent: "center", textAlign: "center", padding: 24 }}>
        <div>
          <h1 style={{ fontSize: 20 }}>Something went wrong</h1>
          <p style={{ color: "#555", fontSize: 14 }}>This is usually temporary. Please try again.</p>
          <button onClick={reset} style={{ marginTop: 12, padding: "8px 16px", borderRadius: 6, border: "1px solid #ccc", background: "#111", color: "#fff" }}>Try again</button>
          {error.digest && <p style={{ color: "#777", fontSize: 12 }}>Reference: {error.digest}</p>}
        </div>
      </body>
    </html>
  );
}
