import { NOTE_COMMENT_LABEL } from "@shared/cardNotes";
import { expect, test } from "vitest";
import { page, userEvent } from "vitest/browser";
import { ANNOTATION_RANGE, ANNOTATION_TITLE } from "../fixtures/cardAnnotations";
import {
  caretDrawn,
  command,
  findWords,
  selected,
  strip,
  toBodyMatch,
  vimWindow,
} from "./cardVisual";

/** Picking words in a card by keys (`./cardVisual`): one window per file. */
test("Enter opens the note popover on the words, Queue gives focus back to them, and y copies", async () => {
  const { bridge, frame } = await vimWindow();
  const { useShellStore } = await import("../../src/renderer/src/app/store");
  const card = useShellStore.getState().cards.find((card) => card.title === ANNOTATION_TITLE);
  if (!card) throw new Error("missing saved annotation example");
  await findWords(ANNOTATION_RANGE);
  await toBodyMatch();
  frame.focus();
  command(bridge, "cards.select-words");
  await expect.poll(selected).toBe(ANNOTATION_RANGE);
  // The Copy and Annotate offer follows the selection.
  await expect
    .poll(() => useShellStore.getState().annotationOffer?.note.excerpt)
    .toBe(ANNOTATION_RANGE);

  await userEvent.keyboard("{Enter}");
  const comment = page.getByRole("textbox", { name: NOTE_COMMENT_LABEL });
  await expect.poll(() => document.activeElement === comment.element()).toBe(true);
  expect(useShellStore.getState().annotationPick).toMatchObject({
    keys: true,
    note: { excerpt: ANNOTATION_RANGE },
  });
  await expect.poll(strip).toBeNull();
  await userEvent.keyboard("Name the batch{Enter}");
  await expect.poll(() => useShellStore.getState().replyNotes[card.id]?.length).toBe(1);
  // The captain's after-queue answer: back to the words, so v goes on at once.
  await expect.poll(() => document.activeElement === frame).toBe(true);

  // Find is still open, so v starts on its current match again; o and e take the moving end to "plain"'s end.
  command(bridge, "cards.select-words");
  // The words are still selected from the note, so the mode is on only once its caret is drawn.
  await expect.poll(caretDrawn).toBe(true);
  await expect.poll(selected).toBe(ANNOTATION_RANGE);
  await userEvent.keyboard("o");
  await userEvent.keyboard("e");
  await expect.poll(selected).toBe("n failed check");
  await userEvent.keyboard("y");
  await expect.poll(strip).toBeNull();
  await expect.poll(selected).toBe("");
  // Headless Chromium's private clipboard, never the person's.
  const reply = document.querySelector<HTMLTextAreaElement>("[data-card-reply] textarea");
  if (!reply) throw new Error("missing reply field");
  reply.focus();
  const modifier = navigator.platform.includes("Mac") ? "Meta" : "Control";
  await userEvent.keyboard(`{${modifier}>}v{/${modifier}}`);
  await expect.poll(() => reply.value).toBe("n failed check");
});
