import { CardStore } from "../../../src/core/storage/cardStore";
import { openDatabase } from "../../../src/core/storage/db";
import type { HomeRead } from "../browserFreshHome";

const ID = "card-cursor-start";
export const asked: HomeRead[] = [["inf:cards:thread", [ID]]];

export const CURSOR_START_TITLE = "Nightly export per project";

/**
 * A body as a crewmate's body file writes it: one element per line, lists
 * indented, so whitespace-only text sits between every two blocks. It runs
 * past the card's height so the body scrolls.
 */
const BODY = `<p>Nightly exports now write one file per project.</p>

<h3>Why</h3>
<p>Exports grew past what one file can hold, so a slow disk timed out halfway through.</p>

<h3>What changed</h3>
<ul>
  <li>Each project writes its own file.</li>
  <li>A project with no closed tasks that day writes no file.</li>
  <li>The folder lists only the projects that changed.</li>
</ul>

<h3>Before</h3>
<p>One file held every project, and a timeout left it half written.</p>

<h3>After</h3>
${Array.from(
  { length: 16 },
  (_, i) => `<p>Check ${i + 1} wrote its file and finished before the next project started.</p>`,
).join("\n")}
`;

export default async function seed(userDataDir: string): Promise<void> {
  const db = openDatabase(userDataDir);
  try {
    new CardStore(db).upsert({
      id: ID,
      author: "firstmate",
      meta: "firstmate",
      title: CURSOR_START_TITLE,
      body: BODY,
      actions: [{ id: "done", label: "Got it", variant: "primary", default: true }],
      priority: 30,
      status: "ready",
      createdAt: Date.now(),
    });
  } finally {
    db.close();
  }
}
