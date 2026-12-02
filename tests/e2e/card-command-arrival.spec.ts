import { expect, type Page, test } from "@playwright/test";
import { CardStore } from "../../src/core/storage/cardStore";
import { openDatabase } from "../../src/core/storage/db";
import type { Card } from "../../src/shared/cards";
import { refuseCardIsComingUp } from "../../src/shared/i18n/messages.generated";
import { scratchDir } from "../helpers/scratchDirs";
import { launchApp } from "./launch";
import { expectNoCard, pagerAt, SHOWN_ENTRY, shownCard } from "./stack";
import { commandSearch, pressWindowKey } from "./windowKeys";

const NOTE = "Release checklist";
const DECISION = "Choose the release window";
const ID = "card-fm-release-window";

function seedReleaseCards(userDataDir: string): void {
  const db = openDatabase(userDataDir);
  try {
    const store = new CardStore(db);
    const base = {
      author: "firstmate",
      meta: "firstmate",
      status: "ready",
      createdAt: Date.now(),
    } as const;
    store.upsert({
      ...base,
      id: "card-fm-release-checklist",
      title: NOTE,
      priority: 30,
      body: "<p>The release checklist is ready for review.</p>",
      actions: [],
    });
    store.upsert({
      ...base,
      id: ID,
      title: DECISION,
      priority: 20,
      body: "<p>Choose when to publish the release. The support team can cover either window.</p>",
      actions: [
        { id: "hold", label: "Hold the release", variant: "secondary" },
        { id: "evening", label: "Tomorrow evening", variant: "secondary" },
        { id: "morning", label: "Tomorrow morning", variant: "primary", default: true },
      ],
    } satisfies Card);
  } finally {
    db.close();
  }
}

async function holdIncoming(page: Page): Promise<void> {
  await page.evaluate((shown) => {
    const animate = Element.prototype.animate;
    Element.prototype.animate = function (frames, options) {
      const motion = animate.call(this, frames, options);
      if (this.matches(shown)) {
        Element.prototype.animate = animate;
        motion.pause();
        motion.currentTime = Number(motion.effect?.getTiming().duration) / 2;
      }
      return motion;
    };
  }, SHOWN_ENTRY);
}

async function heldIncoming(page: Page, finish = false): Promise<boolean> {
  return page.locator(SHOWN_ENTRY).evaluate((entry, finish) => {
    const motion = entry.getAnimations().find((item) => item.playState === "paused");
    if (motion && finish) motion.finish();
    return motion !== undefined;
  }, finish);
}

// INF-7928, approved part 2: a choice belongs to the card only after its reveal finishes.
test("a choice waits for the incoming card, and command search says why", async () => {
  const userDataDir = scratchDir("infinitary-card-command-arrival-");
  seedReleaseCards(userDataDir);
  const launched = await launchApp({ userDataDir, withMockProvider: true });
  try {
    const { app, page } = launched;
    await expect(shownCard(page, NOTE)).toBeVisible();
    await expect(pagerAt(page, 1, 2)).toBeVisible();
    await holdIncoming(page);
    await pressWindowKey(app, "]", ["meta", "shift"]);
    await expect(shownCard(page, DECISION)).toBeVisible();
    await expect.poll(() => heldIncoming(page)).toBe(true);
    await pressWindowKey(app, "1", ["meta"]);
    await pressWindowKey(app, "k", ["meta"]);
    const search = commandSearch(page);
    await expect(search.field).toBeFocused();
    const choice = search.row("cards.choice-1");
    await expect(choice.locator("[data-command-refusal]")).toHaveText(refuseCardIsComingUp());
    await expect(shownCard(page, DECISION)).toBeVisible();
    await expect(choice).toHaveAttribute("aria-disabled", "true");
    await choice.click({ force: true });
    await expect(search.dialog).toBeVisible();
    expect(await heldIncoming(page, true)).toBe(true);
    await expect(choice.locator("[data-command-refusal]")).toHaveCount(0);
    await pressWindowKey(app, "Escape");
    await expect(search.dialog).toHaveCount(0);
    await pressWindowKey(app, "1", ["meta"]);
    await expectNoCard(page, DECISION);
  } finally {
    await launched.close();
  }
  const db = openDatabase(userDataDir);
  try {
    const actions = new CardStore(db).observations(ID).filter((item) => item.kind === "action");
    expect(actions.map((item) => item.payload.actionId)).toEqual(["morning"]);
  } finally {
    db.close();
  }
});
