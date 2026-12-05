import { unstable_cache } from "next/cache";
import { db } from "@/lib/db";
import { reviveDates } from "@/lib/revive";

// The page everyone opens from a shared link. Cached for 20 seconds so a burst of visitors costs the database
// one lookup, not hundreds. Editing, publishing or cancelling an event clears it at once (tag "events").
// Stock is always re-checked on the server at checkout, so a slightly old "tickets left" figure cannot oversell.
const cached = unstable_cache(
  async (slug: string) =>
    db.event.findUnique({
      where: { slug },
      include: { ticketTypes: { where: { isActive: true }, orderBy: { priceMinor: "asc" } } },
    }),
  ["public-event"],
  { revalidate: 20, tags: ["events"] },
);

export async function loadPublicEvent(slug: string) {
  const event = await cached(slug);
  return event ? reviveDates(event) : null;
}
