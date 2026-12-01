import { CARD_OVERLAY_ATTRIBUTE, type OverlayBox } from "@shared/cardOverlay";
import { PLATFORM_ATTRIBUTE } from "@shared/platform";
import { expect, test } from "vitest";
import { page } from "vitest/browser";
import { fakeBridge } from "./bridge";
import { seededHome } from "./freshHome";
import { answerStack, shownEntry, stageAtRest } from "./stack";
import { openWindow } from "./window";

/**
 * On Windows the overlay's panel takes clicks only inside the boxes its page
 * draws (docs/card-overlay.md, "On Windows"; INF-7335's approved plan: "The
 * panel takes clicks only on rectangles the page reports (setShape), not
 * pointer forwarding"), so a click beside the card reaches the game.
 */

const TITLES = ["Overlay card 1", "Overlay card 2"];
/** The panel's width (`OVERLAY_WIDTH`, src/shared/cardOverlay.ts) and a laptop's work area. */
const PANEL = { width: 592, height: 945 };
/** The two peeks above the card, 7 px each (`CARD_PEEK_STEP`). */
const PEEKS = 14;
/** The pager's distance under the card, px (design skill CardStack). */
const PAGER_GAP = 10;

const inside = (boxes: readonly OverlayBox[], x: number, y: number) =>
  boxes.some((b) => x >= b.x && x <= b.x + b.width && y >= b.y && y <= b.y + b.height);

const middle = (selector: string): [number, number] => {
  const element = document.querySelector(selector);
  if (!element) throw new Error(`The overlay draws no ${selector}`);
  const { left, right, top, bottom } = element.getBoundingClientRect();
  return [(left + right) / 2, (top + bottom) / 2];
};

test("on Windows the overlay tells the boxes it draws, which hold the card and its controls and leave the clear area out", async () => {
  const home = await seededHome({ titles: TITLES });
  const bridge = fakeBridge(home);
  answerStack(bridge, home);
  bridge.answer("inf:overlay:start", { cardId: null });
  bridge.answer("inf:overlay:ready", { ok: true });
  bridge.answer("inf:overlay:shape", { ok: true });
  bridge.answer("inf:overlay:wide", { ok: true });
  bridge.answer("inf:overlay:hide", { ok: true });
  document.documentElement.setAttribute(PLATFORM_ATTRIBUTE, "win32");
  document.documentElement.setAttribute(CARD_OVERLAY_ATTRIBUTE, "");
  await page.viewport(PANEL.width, PANEL.height);
  await openWindow(bridge);
  await expect.element(page.getByRole("region", { name: TITLES[0], exact: true })).toBeVisible();
  await stageAtRest();

  const latest = () => bridge.requests("inf:overlay:shape").at(-1)?.[0] ?? [];
  const card = shownEntry()?.getBoundingClientRect();
  if (!card) throw new Error("The overlay shows no card");
  const x = (card.left + card.right) / 2;
  await expect
    .poll(() => inside(latest(), x, (card.top + card.bottom) / 2), {
      message: "the card is in the shape",
    })
    .toBe(true);
  const boxes = latest();
  const drawn: [string, [number, number]][] = [
    ["the next card button", middle('[data-card-pager] button[aria-label="Next card"]')],
    ["the hide button", middle("[data-card-overlay-hide]")],
    ["the message box", middle("[data-overlay-message]")],
  ];
  for (const [what, [px, py]] of drawn) expect(inside(boxes, px, py), what).toBe(true);
  const clear: [string, number, number][] = [
    ["above the card", x, card.top - PEEKS - 4],
    ["between the card and the pager", x, card.bottom + PAGER_GAP / 2],
    ["the panel's leading side", 4, (card.top + card.bottom) / 2],
  ];
  for (const [where, px, py] of clear) expect(inside(boxes, px, py), where).toBe(false);
  // Windows has no pointer forwarding here: the page never tells where the pointer is.
  window.dispatchEvent(new MouseEvent("mousemove", { clientX: x, clientY: card.top + 10 }));
  expect(bridge.requests("inf:overlay:pointer")).toEqual([]);
  expect([...new Set(bridge.unanswered)]).toEqual([]);
});
