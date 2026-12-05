import { expect } from "vitest";
import { commands, page, userEvent } from "vitest/browser";
import { fakeBridge } from "./bridge";
import { ADDRESSES, unansweredOf } from "./devicesTab";
import { freshHome, subscribed } from "./freshHome";
import { answerStack } from "./stack";
import { openSize, openWindow } from "./window";

/**
 * A let-go update card's Update now, pressed and traced whole (INF-7992's
 * approved plan; docs/devices.md, "Saving work before an update"): the card
 * the home's nudge raised after the update by itself was let go at its save's
 * limit, the crew's own answer to its press, this window's Devices tab, and
 * the home's update of that computer (tests/helpers/letGoCardTrace.ts). The
 * window's card stack, press and Devices answers are the trace's, the rest a
 * fresh home's. `before` and `after` are what the computer was given before
 * the press and after it.
 */
export async function pressUpdateNow(
  kind: "release" | "source",
  given: { before: string | string[]; after: string | string[] },
): Promise<void> {
  const { deviceId, card } = await commands.letGoCardTrace("start", kind);
  const home = subscribed({ ...freshHome(), "inf:cards:list": [card] });
  const bridge = fakeBridge(home);
  answerStack(bridge, home);
  bridge.answer("inf:cards:thread", (cardId) => ({ cardId, messages: [] }));
  bridge.answer("inf:cards:act", (...args) => commands.letGoCardTrace("act", ...args) as never);
  bridge.answer("inf:devices:list", () => commands.letGoCardTrace("devices"));
  bridge.answer("inf:devices:addresses", ADDRESSES);
  bridge.answer("inf:devices:sign-ins", []);
  bridge.answer("inf:devices:nearby", (watching) => ({
    state: watching ? "looking" : "off",
    user: null,
    macs: [],
  }));
  bridge.answer(
    "inf:devices:update",
    (...args) => commands.letGoCardTrace("update", ...args) as never,
  );
  await openSize();
  await openWindow(bridge);
  // Only the ordinary save ran, and was let go: nothing there was cut or sent.
  expect(await commands.letGoCardTrace("observed")).toEqual({
    saves: [null],
    given: given.before,
    behind: true,
    cardUp: true,
  });

  await userEvent.click(
    page
      .getByRole("region", { name: card.title, exact: true })
      .getByRole("button", { name: "Update now", exact: true }),
  );
  await expect
    .poll(() => bridge.requests("inf:devices:update"))
    .toEqual([[deviceId, { now: true }]]);
  // The retry's mode is read the moment its save arrives, so a retry that lost
  // Update now fails on that mode rather than waiting out a finish it never reaches.
  await expect
    .poll(async () => (await commands.letGoCardTrace("observed")).saves.length, {
      timeout: 10_000,
    })
    .toBe(2);
  expect((await commands.letGoCardTrace("observed")).saves).toEqual([null, true]);
  await expect
    .poll(() => commands.letGoCardTrace("observed"), { timeout: 10_000 })
    .toEqual({ saves: [null, true], given: given.after, behind: false, cardUp: false });
  expect(unansweredOf(bridge)).toEqual([]);
}
