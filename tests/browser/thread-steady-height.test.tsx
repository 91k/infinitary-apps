import type { CardMessage, CardThread } from "@shared/cards";
import { expect, test } from "vitest";
import { page, userEvent } from "vitest/browser";
import { fakeBridge } from "./bridge";
import { seededHome } from "./freshHome";
import { inShown, stageAtRest } from "./stack";
import { openWindow } from "./window";

/**
 * The card stays still while `working` comes and goes (INF-7551). The
 * captain: "when 'working' shows up, it occupies some height. but after the
 * agent is done working, the working row hides again, and it shrinks the
 * height. this causes the card to thrash up and down". The card beside its
 * open thread takes the thread's height and the stage keeps it centred, so
 * a row added and removed on every first mate turn moved both its edges.
 */

const TITLE = "Two ways to phrase the welcome";
const ANSWER =
  "Done: I moved the caption above the chips and kept the chips one line under it. The card now leads with the words.";

/** A macrotask later: what the core sends next reaches the window in a render of its own. */
const later = () => new Promise<void>((resolve) => setTimeout(resolve));

type Box = { top: number; height: number };

test("a first mate card keeps its top and height as working shows and hides", async () => {
  const bridge = fakeBridge(await seededHome({ title: TITLE }));
  const messages: CardMessage[] = [];
  const say = (cardId: string, who: CardMessage["who"], text: string) =>
    messages.push({ id: messages.length + 1, cardId, who, text, at: Date.now() });
  bridge.answer("inf:cards:reply", (cardId, reply) => {
    const text = typeof reply === "string" ? reply : (reply.text ?? "");
    say(cardId, "captain", text);
    void (async () => {
      await later();
      say(cardId, "firstmate", ANSWER);
      bridge.push("inf:cards:thread", { cardId, messages: [...messages] } satisfies CardThread);
    })();
    return { cardId, messages: [...messages] } satisfies CardThread;
  });
  bridge.answer("inf:cards:seen-update", { ok: true });
  await page.viewport(1280, 800);
  await openWindow(bridge);
  await expect.element(page.getByRole("region", { name: TITLE, exact: true })).toBeVisible();

  const field = inShown("[data-card-reply] textarea");
  await userEvent.click(field);
  await userEvent.fill(field, "lead with the caption please");
  await userEvent.click(page.getByRole("button", { name: "Chat", exact: true }));
  const list = () => inShown("[data-card-thread] [data-thread-messages]");
  await expect
    .poll(() => list().querySelectorAll('[data-thread-message="firstmate"]').length)
    .toBe(1);
  // Reading, not typing: the field's focus is no part of what moves the card.
  (document.activeElement as HTMLElement | null)?.blur();
  await stageAtRest();

  const box = (): Box => {
    const { top, height } = inShown("[data-card-surface]").getBoundingClientRect();
    return { top, height };
  };
  const idle = box();
  const working = () => list().querySelector("[data-thread-working]");
  const readings: { at: string; box: Box }[] = [];
  for (const turn of [1, 2]) {
    bridge.push("inf:event", { type: "firstmate_state", busy: true });
    await expect.poll(working).not.toBeNull();
    await stageAtRest();
    readings.push({ at: `working ${turn}`, box: box() });
    bridge.push("inf:event", { type: "firstmate_state", busy: false });
    await expect.poll(working).toBeNull();
    await stageAtRest();
    readings.push({ at: `idle ${turn}`, box: box() });
  }
  const moved = readings.filter(
    ({ box: { top, height } }) =>
      Math.abs(top - idle.top) > 0.5 || Math.abs(height - idle.height) > 0.5,
  );
  expect(moved, `the card at rest: ${JSON.stringify(idle)}`).toEqual([]);
  expect([...new Set(bridge.unanswered)]).toEqual([]);
});
