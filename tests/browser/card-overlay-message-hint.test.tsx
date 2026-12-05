import { presetKeymap } from "@shared/keymap";
import { expect, test } from "vitest";
import { page, userEvent } from "vitest/browser";
import { box, boxLocator, openOverlay, TITLES } from "./overlayMessage";
import { stageAtRest } from "./stack";

/**
 * The overlay's message box shows the window's hint (docs/card-overlay.md,
 * "The message box"). The captain: "but it missed the keybind hints like
 * \"press i to write a message\" which is really nice. also, \"for a
 * crewmate\" is not accurate - the message goes to first mate", and chose
 * "message your first mate" for the typed-only line.
 * Under Vim's keys, while a card holds focus the box names the key that
 * reaches it; once the box holds focus it reads the typed-only line.
 */

test("under Vim's keys, the box reads press i while a card holds focus and message your first mate once it holds focus", async () => {
  await openOverlay(TITLES, null, presetKeymap("vim"));
  await expect.element(page.getByRole("region", { name: TITLES[0], exact: true })).toBeVisible();
  await stageAtRest();

  // Section: a card holds focus, so the hint names the key that reaches the box.
  expect(document.activeElement).not.toBe(box());
  await expect.poll(() => box()?.placeholder).toBe("press i to write a message");

  // Section: in the box, the hint is the typed-only line.
  await userEvent.click(boxLocator());
  await expect.poll(() => box()?.placeholder).toBe("message your first mate");
});
