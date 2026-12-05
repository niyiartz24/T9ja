/** Writes one clear line to the server log for every failed request, with the digest the browser shows. Search the log for that digest. */
export async function onRequestError(
  err: unknown,
  request: { path: string; method: string },
  context: { routePath?: string; routeType?: string },
) {
  const e = err as Error & { digest?: string };
  console.error(
    JSON.stringify({
      kind: "request-error", digest: e?.digest, path: request.path, method: request.method,
      route: context.routePath, routeType: context.routeType, name: e?.name, message: (e?.message ?? "").slice(0, 500),
    }),
  );
}
