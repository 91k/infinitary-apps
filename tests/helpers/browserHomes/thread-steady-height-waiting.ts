import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { CardStore } from "../../../src/core/storage/cardStore";
import { openDatabase } from "../../../src/core/storage/db";
import { seedTask } from "../../../src/core/tasks/seedTask";
import { TaskService } from "../../../src/core/tasks/taskService";
import type { HomeRead } from "../browserFreshHome";

const CARD_ID = "crew-steady-card";
const TASK_ID = "crew-steady";

/** What the thread-steady-height-waiting test's story reads back. */
type Input = { title: string };

/**
 * The card's thread, read when the card shows, and the task's record, which
 * the working row reads for what the crewmate is doing on the reply.
 */
export const asked: HomeRead[] = [
  ["inf:cards:thread", [CARD_ID]],
  ["inf:tasks:detail", [TASK_ID]],
];

/**
 * A crewmate's plan card with one exchange already in its thread, enough to
 * make the thread the taller column beside the card, its crewmate idle
 * between turns, so a reply waits for the crewmate's answer.
 */
export default function seed(userDataDir: string, { title }: Input): void {
  const db = openDatabase(userDataDir);
  try {
    // A real idle task has a working copy; without one it is not started.
    const worktreeDir = join(userDataDir, "crew", TASK_ID);
    mkdirSync(worktreeDir, { recursive: true });
    seedTask(new TaskService({ db, strict: true }), {
      id: TASK_ID,
      title: "Plan the launch checklist",
      status: "idle",
      worktreeDir,
    });
    const cards = new CardStore(db);
    cards.upsert({
      id: CARD_ID,
      taskId: TASK_ID,
      author: "crewmate",
      meta: "Plan the launch checklist",
      priority: 30,
      title,
      body: "<p>Ship the checklist as one page, with the owners beside each step.</p><p>The dates come from the release calendar.</p>",
      status: "ready",
      createdAt: Date.now(),
      actions: [
        { id: "defer", label: "Save and defer", variant: "secondary" },
        { id: "build", label: "Approve and build", variant: "primary", default: true },
      ],
    });
    cards.appendMessage({
      cardId: CARD_ID,
      who: "captain",
      text: "where do the dates come from, and who keeps them current once the checklist ships?",
    });
    cards.appendMessage({
      cardId: CARD_ID,
      who: "crewmate",
      text: "The dates come from the release calendar the team already keeps. The checklist reads them when it is drawn, so whoever moves a date in the calendar moves it here too, and nobody edits the checklist by hand.",
    });
  } finally {
    db.close();
  }
}
