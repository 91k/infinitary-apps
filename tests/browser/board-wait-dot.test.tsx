import type { TaskBoard } from "@shared/tasks";
import { afterEach, expect, test, vi } from "vitest";
import { presentBoard } from "../../src/shared/taskWaiting";
import { mountBoard, unmountBoard } from "./boardCard";
import { seededHome } from "./freshHome";

// The panel's build reads its stylesheet as text (src/panels/stylesheet.d.ts);
// `mountBoard` lays the page out from the same file.
vi.mock("../../src/panels/now/board.css", () => ({ default: "" }));

/**
 * A board tile's wait reads with a space on both sides of its dot, as in
 * "0 of 1 parts finished · INF-1" (INF-10130: a tile the captain asked for lost the
 * space before its dot beside a crew filing's tile that kept it).
 *
 * Layer: the Tasks panel's board card in one page with its own stylesheet,
 * drawing the board a real core read from a seeded home, as the window
 * presents it to the panel.
 */

const TITLES = {
  origin: "Tidy the search results page",
  asked: "Chart the harbour",
  filed: "Retry the export when the disk is full",
};

afterEach(unmountBoard);

/** The room drawn before and after the first middle dot of a tile's status, px. */
function dotRoom(host: HTMLElement, key: string): { before: number; after: number } {
  const status = host.querySelector(
    `[data-board-tile][data-board-key="${key}"] [data-board-status]`,
  );
  if (!status) throw new Error(`${key} drew no tile status`);
  const glyphs: { ch: string; box: DOMRect }[] = [];
  const walker = document.createTreeWalker(status, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    for (let at = 0; at < (node.textContent ?? "").length; at++) {
      const range = document.createRange();
      range.setStart(node, at);
      range.setEnd(node, at + 1);
      glyphs.push({ ch: range.toString(), box: range.getBoundingClientRect() });
    }
  }
  const dot = glyphs.findIndex((glyph) => glyph.ch === "·");
  const ink = (glyph: { ch: string; box: DOMRect }) =>
    glyph.ch.trim() !== "" && glyph.box.width > 0;
  const previous = glyphs.slice(0, Math.max(dot, 0)).findLast(ink);
  const next = glyphs.slice(dot + 1).find(ink);
  const box = glyphs[dot]?.box;
  if (!box || !previous || !next)
    throw new Error(`${key}'s status has no dot between words: ${status.textContent}`);
  return { before: box.left - previous.box.right, after: next.box.left - box.right };
}

test("a board tile's wait reads with a space on both sides of its dot", async () => {
  const home = await seededHome(TITLES);
  const board = presentBoard(home["inf:tasks:board"] as TaskBoard, []);
  const keyOf = (title: string) => {
    const key = board.tasks.find((task) => task.title === title)?.key;
    if (!key) throw new Error(`The seeded board lists no "${title}"`);
    return key;
  };
  const host = mountBoard(board);
  for (const title of [TITLES.asked, TITLES.filed]) {
    const key = keyOf(title);
    await expect
      .poll(() =>
        host.querySelector(`[data-board-tile][data-board-key="${key}"] [data-board-wait]`),
      )
      .not.toBeNull();
    const { before, after } = dotRoom(host, key);
    expect(after, `${title}: the space after the dot`).toBeGreaterThan(1);
    expect(before, `${title}: the space before the dot`).toBeCloseTo(after, 0);
  }
});
