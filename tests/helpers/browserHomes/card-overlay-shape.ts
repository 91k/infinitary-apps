import { CardStore } from "../../../src/core/storage/cardStore";
import { openDatabase } from "../../../src/core/storage/db";
import type { HomeRead } from "../browserFreshHome";

type Input = { titles: string[] };

/** Each card's thread, read when it shows or is prepared. */
export const asked: HomeRead[] = [
  ["inf:cards:thread", ["overlay-1"]],
  ["inf:cards:thread", ["overlay-2"]],
];

/** Two unseen notes from the first mate, so the pager shows under the first. */
export default function seed(userDataDir: string, { titles }: Input): void {
  const db = openDatabase(userDataDir);
  try {
    const cards = new CardStore(db);
    for (const [i, title] of titles.entries())
      cards.upsert({
        id: `overlay-${i + 1}`,
        author: "firstmate",
        meta: "firstmate",
        priority: 50,
        title,
        body: `<p>Card ${i + 1} of the overlay's stack.</p>`,
        status: "ready",
        createdAt: i + 1,
        actions: [],
      });
  } finally {
    db.close();
  }
}
