import type { PanelCommand } from "@shared/keyboard";
import { keymapSnapshot, presetKeymap } from "@shared/keymap";
import { expect, test } from "vitest";
import { userEvent } from "vitest/browser";
import { fakeBridge } from "./bridge";
import { command, cursorChar, cursorDrawn } from "./cardVisual";
import { seededHome } from "./freshHome";
import { bodyDrawn, inCardBody, inShown, stageAtRest } from "./stack";
import { openSize, openWindow } from "./window";

/**
 * INF-9744: on a card body written one block per line, as crewmates write
 * it, the first move key under Vim keys showed the cursor several blocks
 * down, and v at rest started its selection there. Both start from the
 * first character in view, the top of the body on a card never scrolled.
 * The seed (tests/helpers/browserHomes/card-cursor-start.ts) opens with
 * "Nightly exports now write one file per project."
 */
const TITLE = "Nightly export per project";

async function vimCard() {
  const bridge = fakeBridge(await seededHome());
  const vim = { saved: presetKeymap("vim"), unreadable: false };
  bridge.answer("inf:keyboard:keymap", keymapSnapshot(vim, 1));
  bridge.answer("inf:keyboard:panels", (panels) =>
    keymapSnapshot(vim, 1, panels as PanelCommand[]),
  );
  await openSize();
  await openWindow(bridge);
  const frame = await bodyDrawn(TITLE);
  await stageAtRest();
  const entry = document.querySelector<HTMLElement>('[data-stage-entry="shown"]');
  if (!entry) throw new Error("missing shown card");
  entry.focus();
  return { bridge, frame };
}

/** The cursor's top and the view's top, both in the body's own coordinates. */
const cursorAgainstView = async (frame: HTMLIFrameElement) => {
  const scroller = inShown("[data-card-body]") as HTMLElement;
  const viewTop = scroller.getBoundingClientRect().top - frame.getBoundingClientRect().top;
  const cursor = await inCardBody(TITLE, () => {
    const el = document.querySelector<HTMLElement>("[data-inf-cursor]");
    return el
      ? { top: Number.parseFloat(el.style.top), height: Number.parseFloat(el.style.height) }
      : null;
  });
  return { viewTop, cursor };
};

test("the first w and v at rest start at the top of a body written one block per line", async () => {
  const { bridge, frame } = await vimCard();
  expect(await cursorDrawn(TITLE)).toBe(false);

  await userEvent.keyboard("w");
  await expect.poll(() => cursorDrawn(TITLE)).toBe(true);
  expect(await cursorChar(TITLE)).toBe("e");
  expect(
    await inCardBody(TITLE, () => {
      const el = document.querySelector<HTMLElement>("[data-inf-cursor]");
      if (!el) return null;
      el.style.visibility = "hidden";
      const under = document.elementFromPoint(
        Number.parseFloat(el.style.left) + 2 - window.scrollX,
        Number.parseFloat(el.style.top) + 2 - window.scrollY,
      );
      el.style.visibility = "";
      return under?.textContent ?? null;
    }),
  ).toBe("Nightly exports now write one file per project.");

  // Space scrolls the body and carries the cursor to the first line now in view, which may be cut by the view's top edge.
  await userEvent.keyboard(" ");
  await expect
    .poll(async () => {
      const { viewTop, cursor } = await cursorAgainstView(frame);
      return viewTop > 0 && cursor !== null && cursor.top + cursor.height > viewTop;
    })
    .toBe(true);
  const carried = await cursorAgainstView(frame);
  if (!carried.cursor) throw new Error("cursor hidden after the carry");
  expect(carried.cursor.top - carried.viewTop).toBeLessThan(carried.cursor.height * 2);

  await userEvent.keyboard("{Escape}");
  await expect.poll(() => cursorDrawn(TITLE)).toBe(false);
  (inShown("[data-card-body]") as HTMLElement).scrollTo({ top: 0 });
  await expect.poll(() => (inShown("[data-card-body]") as HTMLElement).scrollTop).toBe(0);

  command(bridge, "cards.select-words");
  await expect
    .poll(() => inCardBody(TITLE, () => window.getSelection()?.toString() ?? ""))
    .toBe("N");
});
