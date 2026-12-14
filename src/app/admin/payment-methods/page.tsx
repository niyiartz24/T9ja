
import { getMethodStates } from "@/lib/payments/availability";
import { listProviders } from "@/lib/payments/registry";
import { Badge } from "@/components/ui/badge";
import { MethodRow } from "./method-row";

const NEEDS: Record<string, string> = {
  payonus: "PAYONUS_CLIENT_ID, PAYONUS_CLIENT_SECRET and PAYONUS_BUSINESS_ID",
  korapay: "KORAPAY_SECRET_KEY",
  budpay: "BUDPAY_SECRET_KEY",
};

export default async function PaymentMethodsPage() {
  const states = await getMethodStates();

  const enabledList = (
    process.env.PAYMENT_PROVIDERS ??
    process.env.PAYMENT_PROVIDER ??
    ""
  )
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);

  return (
    <main className="mx-auto max-w-3xl space-y-8 px-6 py-10">
      <div>
        <h1 className="text-2xl font-semibold">Payment methods</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          If a method is having trouble, switch it off here. Customers still
          see it, greyed out, with your message, and can pick another method.
          Payments already in progress are not affected.
        </p>
      </div>

      <ul className="space-y-4">
        {listProviders().map((p) => {
          const s = states[p.name];
          const listed = enabledList.includes(p.name);
          const configured = p.isConfigured
            ? p.isConfigured()
            : true;
          const live = listed && configured;

          return (
            <li
              key={p.name}
              className="space-y-3 rounded-lg border p-4"
            >
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="font-semibold">{p.label}</h2>

                {live ? (
                  s?.available === false ? (
                    <Badge variant="secondary">Switched off</Badge>
                  ) : (
                    <Badge>Live</Badge>
                  )
                ) : (
                  <Badge variant="outline">Not offered</Badge>
                )}
              </div>

              {!configured && (
                <p className="text-sm text-muted-foreground">
                  Not offered yet: add{" "}
                  {NEEDS[p.name] ?? "its settings"} on the server.
                </p>
              )}

              {configured && !listed && (
                <p className="text-sm text-muted-foreground">
                  Add &quot;{p.name}&quot; to PAYMENT_PROVIDERS on the
                  server to offer it.
                </p>
              )}

              <MethodRow
                name={p.name}
                available={s?.available !== false}
                message={s?.message ?? ""}
                configured={live}
              />
            </li>
          );
        })}
      </ul>
    </main>
  );
}
