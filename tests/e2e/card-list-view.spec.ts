import { expect, type Page, test } from "@playwright/test";
import { CardStore } from "../../src/core/storage/cardStore";
import { openDatabase } from "../../src/core/storage/db";
import { seedTask } from "../../src/core/tasks/seedTask";
import { TaskService } from "../../src/core/tasks/taskService";
import * as m from "../../src/shared/i18n/messages.generated";
import { scratchDir } from "../helpers/scratchDirs";
import { launchApp } from "./launch";
import { promptInput } from "./prompt";
import { expectNoCard, shownCard } from "./stack";
import { regionAfter } from "./windowKeys";

// The card list view (the captain's ask: "switch between the stack view and
// the list view ... jump straight to a card i want to handle - once i dealt
// with that card, it comes back to the list view"), through the window's own
// controls and keys: open a row, go back, handle a card, and the list again.

const seeds = [
  { id: "list-1", task: "Write the setup guide", title: "Approve the outline for the setup guide" },
  {
    id: "list-2",
    task: "Plan the payments work",
    title: "Which payment methods should the first release take?",
  },
  { id: "list-3", task: "Fix the rate limit on search", title: "Ship the rate limit fix today?" },
  { id: "list-4", task: "Measure search speed", title: "Publish the search speed measurements?" },
  { id: "list-5", task: "Update the docs site", title: "The docs site is updated", note: true },
] as const;

const list = (page: Page) => page.locator("[data-card-list-resting]");
const rows = (page: Page) => list(page).getByRole("option");
const litRow = (page: Page) => list(page).locator('[role="option"][aria-selected="true"]');
const viewSwitch = (page: Page, to: "list" | "stack" | "back") =>
  page.locator(`[data-card-view-switch="${to}"] button`);

function seed(userDataDir: string): void {
  const db = openDatabase(userDataDir);
  const tasks = new TaskService({ db, strict: true });
  const cards = new CardStore(db);
  seeds.forEach((row, index) => {
    const task = seedTask(tasks, { id: `task-${row.id}`, title: row.task, status: "idle" });
    cards.upsert({
      id: row.id,
      title: row.title,
      body: `<p>${row.title}</p>`,
      author: "crewmate",
      meta: "crewmate",
      taskId: task.id,
      priority: 20,
      status: "ready",
      // A note offers only its acknowledgement.
      actions:
        "note" in row
          ? []
          : [
              { id: "yes", label: "Approve", default: true },
              { id: "no", label: "Not now" },
            ],
      createdAt: Date.now() - (seeds.length - index) * 600_000,
    });
  });
  db.close();
}

// biome-ignore lint/correctness/noEmptyPattern: Playwright fixture signature.
test("the card list opens a card, goes back, and returns once the card is handled", async ({}) => {
  const userDataDir = scratchDir("infinitary-card-list-");
  seed(userDataDir);
  const first = await launchApp({ userDataDir, withMockProvider: true });
  try {
    const { page } = first;
    await expect(shownCard(page, seeds[0].title)).toBeVisible();
    // The first card counts as seen only once it has rested in view; until
    // then it is still new, and a card that leaves brings up the first new one.
    await expect(page.locator("[data-card-new]")).toHaveText("4 new");

    // List shows every card as a row, in the pager's order.
    await viewSwitch(page, "list").click();
    await expect(rows(page)).toHaveText(seeds.map((row) => new RegExp(literal(row.title))));
    await expect(shownCard(page, seeds[0].title)).toHaveCount(0);
    await expect(page.locator("[data-card-list-count]")).toHaveText("5 cards");

    // A row press opens its card in front of the list; Esc goes back with that row lit.
    await rows(page).nth(1).click();
    await expect(shownCard(page, seeds[1].title)).toBeVisible();
    await expect(viewSwitch(page, "back")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(litRow(page)).toContainText(seeds[1].title);

    // From the keyboard alone: the list holds focus, ↓ lights the third row,
    // ↑ the second again, and Enter opens it.
    await expect(list(page).getByRole("listbox")).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await expect(litRow(page)).toContainText(seeds[2].title);
    await page.keyboard.press("ArrowUp");
    await page.keyboard.press("Enter");
    await expect(shownCard(page, seeds[1].title)).toBeVisible();

    // Handling the card brings the list back, one row fewer, the next row lit.
    await shownCard(page, seeds[1].title)
      .locator("[data-card-actions] button", { hasText: "Approve" })
      .click();
    await expectNoCard(page, seeds[1].title);
    await expect(rows(page)).toHaveCount(4);
    await expect(litRow(page)).toContainText(seeds[2].title);

    // A row's quick actions act on it without opening it, though the row's
    // faded time lies over them, and the list stays at rest on its lit row:
    // Put aside folds the row away at the foot, a note's check ends it.
    const row = (title: string) => rows(page).filter({ hasText: title });
    // Pressed once shown in full, as a person presses them: while they fade
    // in they draw above the time and hide what this step guards.
    const hoverShown = async (title: string) => {
      await row(title).hover();
      await expect(row(title).locator("[data-list-row-quick]")).toHaveCSS("opacity", "1");
    };
    await hoverShown(seeds[3].title);
    await row(seeds[3].title).locator("[data-list-put-aside]").click();
    await expect(rows(page)).toHaveCount(3);
    await expect(list(page).locator("[data-card-list-aside]")).toContainText(
      m.uiCardListAside({ count: 1 }),
    );
    await hoverShown(seeds[4].title);
    await row(seeds[4].title).locator("[data-answer-done-control]").click();
    await expect(rows(page)).toHaveCount(2);
    await expect(list(page)).toBeVisible();
    await expect(litRow(page)).toContainText(seeds[2].title);
  } finally {
    await first.close();
  }

  // The view is kept: the app opens in the list again.
  const second = await launchApp({ userDataDir, withMockProvider: true });
  try {
    await expect(rows(second.page)).toHaveCount(2);
    // The resting list is the window's card part: F6 from the message box reaches it.
    await promptInput(second.page).click();
    let at: string | null = "main-message";
    for (let i = 0; i < 6 && at !== "card"; i++)
      at = await regionAfter(second.app, second.page, at, "F6");
    expect(at).toBe("card");
    await expect(list(second.page).getByRole("listbox")).toBeFocused();
    await viewSwitch(second.page, "stack").click();
    await expect(list(second.page)).toHaveCount(0);
  } finally {
    await second.close();
  }
});

const literal = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
