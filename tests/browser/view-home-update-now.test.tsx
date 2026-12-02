import type { ThisMac } from "@shared/devices";
import type { HomeUpdate } from "@shared/homeUpdate";
import { COMPUTER_LOCALE_ATTRIBUTE } from "@shared/i18n/languages";
import * as m from "@shared/i18n/messages.generated";
import { expect, test } from "vitest";
import { commands, page, userEvent } from "vitest/browser";
import { fakeBridge } from "./bridge";
import { shown, unansweredOf } from "./devicesTab";
import { freshHome } from "./freshHome";
import { openSize, openWindow } from "./window";

/** This window controls the first mate on Mac mini, which answers its update from here. */
const VIEW: ThisMac = {
  role: "view",
  name: "Mac mini",
  address: "192.168.1.20",
  joinedAt: Date.now() - 3_600_000,
  contact: "in-reach",
  readOnly: null,
  heardAt: Date.now(),
  caughtUp: 0,
  homeUpdates: true,
};

/** Mac mini's update after its save's limit let it go, offered again with the work it waited for. */
const LET_GO: HomeUpdate = {
  version: "0.8.13",
  channel: "stable",
  offered: "0.8.14",
  step: "offered",
  waitingFor: [],
  stops: { tasks: ["Fix the footer"], jobs: 0 },
  problem: null,
  letGo: { tasks: ["Fix the footer"] },
};

/** Mac mini's crew work saving for the update, with the time its save's limit lets the update go. */
const SAVING: HomeUpdate = {
  ...LET_GO,
  step: "saving",
  waitingFor: ["Fix the footer"],
  letGo: undefined,
  until: Date.UTC(2026, 11, 1, 18, 30),
};

/** A clock time in the window's own region (docs/i18n.md, "Dates and times"). */
function clockTime(at: number): string {
  const tag = document.documentElement.getAttribute(COMPUTER_LOCALE_ATTRIBUTE);
  let region: string | undefined;
  try {
    region = tag ? Intl.getCanonicalLocales(tag)[0] : undefined;
  } catch {
    region = undefined;
  }
  return new Date(at).toLocaleTimeString(region, { hour: "numeric", minute: "2-digit" });
}

// The update save limit on a paired Mac (docs/view.md, "Updating the first
// mate's computer"): once the home's save let its update go, the row offers
// Update now, and only its confirmation asks the home to install with no wait.
test("on a view, Update now asks the first mate's computer to install with no wait only once confirmed", async () => {
  const bridge = fakeBridge(freshHome());
  bridge.answer("inf:devices:this-mac", VIEW);
  let home = SAVING;
  bridge.answer("inf:home-update:status", () => home);
  // The home answers the view's install with its own handler, wired as the core wires it.
  const windowAsked: unknown[] = [];
  bridge.answer("inf:home-update:install", async (...args) => {
    const through = await commands.homeUpdateInstall(...args);
    windowAsked.push(...through.windowAsked);
    return through.update;
  });
  await openSize();
  await openWindow(bridge);
  await userEvent.click(page.getByRole("button", { name: "Settings", exact: true }));
  await userEvent.click(page.getByRole("tab", { name: "General", exact: true }));

  // While Mac mini saves its crew's work, the row says when the save's limit lets the update go.
  const saving = await shown('[data-home-update="saving"] [role="status"]');
  expect(saving.textContent).toBe(
    [
      m.viewHomeUpdateSaving({ name: "Mac mini" }),
      m.viewHomeUpdateWaitingFor({ tasks: "Fix the footer" }),
      m.devicesUpdateSavingUntil({ time: clockTime(Date.UTC(2026, 11, 1, 18, 30)) }),
    ].join(" "),
  );
  // Its limit let the update go: the row's next read says why, and offers Update now.
  home = LET_GO;
  await expect
    .poll(
      () => document.querySelector('[data-home-update="offered"] [role="status"]')?.textContent,
      {
        timeout: 10_000,
      },
    )
    .toBe(
      `${m.viewHomeUpdateOffered({ name: "Mac mini", version: "0.8.14" })} ${m.devicesUpdateLetGoRow({ tasks: "Fix the footer", minutes: "30" })}`,
    );
  await userEvent.click(page.getByRole("button", { name: "Update now", exact: true }));
  await shown("[data-home-update-confirm]");
  expect(bridge.requests("inf:home-update:install")).toEqual([]);
  expect(windowAsked).toEqual([]);

  await userEvent.click(page.getByRole("button", { name: "Update now", exact: true }));
  await expect.poll(() => bridge.requests("inf:home-update:install")).toEqual([[{ now: true }]]);
  // Through the home's handler, the window beside its first mate is asked to install with no wait.
  await expect.poll(() => windowAsked).toEqual([{ kind: "update", step: "install", now: true }]);
  expect(unansweredOf(bridge)).toEqual([]);
});
