import { DEFAULT_CARD_OVERLAY } from "@shared/cardOverlay";
import { PLATFORM_ATTRIBUTE } from "@shared/platform";
import { expect, test } from "vitest";
import { page, userEvent } from "vitest/browser";
import { fakeBridge } from "./bridge";
import { freshHome } from "./freshHome";
import { openWindow } from "./window";

/**
 * INF-7335's approved plan: "Where the overlay cannot work, the row says why
 * and keeps the switch off: ... and a Windows PC on Arm".
 */
test("on a Windows PC on Arm the overlay's row says why and its switch stays off", async () => {
  const home = freshHome();
  const bridge = fakeBridge(home);
  bridge.answer("inf:overlay:settings", { ...DEFAULT_CARD_OVERLAY, problem: "arm" });
  // A Windows window draws its own title bar buttons, which ask whether it is maximized.
  bridge.answer("inf:window:state", { maximized: false });
  document.documentElement.setAttribute(PLATFORM_ATTRIBUTE, "win32");
  await page.viewport(1280, 900);
  await openWindow(bridge);
  await userEvent.click(page.getByRole("button", { name: "Settings", exact: true }));
  await userEvent.click(page.getByRole("tab", { name: "Keyboard", exact: true }));
  const row = page.getByText(
    "Cards over other apps do not work on a Windows PC on Arm yet, so this switch stays off.",
  );
  await expect.element(row).toBeVisible();
  const toggle = page.getByRole("switch", { name: "Show cards over other apps", exact: true });
  await expect.element(toggle).not.toBeChecked();
  await expect.element(toggle).toBeDisabled();
  await expect
    .element(
      page.getByRole("button", {
        name: "Change the key that shows cards over other apps",
        exact: true,
      }),
    )
    .toBeDisabled();
  expect(bridge.requests("inf:overlay:settings:set")).toEqual([]);
  expect([...new Set(bridge.unanswered)]).toEqual([]);
});
