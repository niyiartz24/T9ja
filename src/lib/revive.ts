const DATE_KEY = /At$/;

/** Cached data is stored as JSON, so dates come back as text. Turns fields named ...At back into Dates, at any depth. */
export function reviveDates<T>(value: T): T {
  if (Array.isArray(value)) return value.map((v) => reviveDates(v)) as unknown as T;
  if (value && typeof value === "object" && !(value instanceof Date)) {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([k, v]) => [
        k,
        typeof v === "string" && DATE_KEY.test(k) && !Number.isNaN(Date.parse(v)) ? new Date(v) : reviveDates(v),
      ]),
    ) as T;
  }
  return value;
}
