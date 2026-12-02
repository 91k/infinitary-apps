/**
 * INF-7974's reproduction, re-typed to INF-7992's approved plan (bound 30
 * minutes, ending "let the update go"): an update's save waits for a task
 * whose running call - a check watch on a conflicted branch - never ends.
 * At 30 minutes the save lets the update go, naming that task, and the idle
 * task held meanwhile gets its turn; Update now cuts the turn instead.
 */

import {
  type DeviceUpdateNudgeFacts,
  deviceUpdateActions,
  deviceUpdateBody,
  deviceUpdateCardId,
  deviceUpdateMeta,
  deviceUpdateTitle,
} from "@shared/deviceUpdateNudge";
import * as m from "@shared/i18n/messages.generated";
import { type Said, saidLine } from "@shared/i18n/said";
import { UPDATE_SAVE_LIMIT_MS } from "@shared/workUpdate";
import { describe, expect, it, vi } from "vitest";
import {
  fakeCrewmate,
  fakeCrewTimersEachTest,
  intentOf,
  setup,
  tick,
} from "../../../tests/helpers/crewHarness";
import type { BrowserViewer } from "../browser/browserViews";
import { createUpdateHold, crewWorkHeldThere } from "../update/updateHold";
import { type CrewWorkForUpdate, createUpdateSaving, sayingLetGo } from "../update/updateWork";
import { QUIT_SETTLE_MS } from "./crewRuntime";

fakeCrewTimersEachTest();

const WATCHER = "Watch the pull request's checks";
const MINUTE = 60_000;

/**
 * A crewmate whose running call never finishes, stopping safely as Pi's and
 * Claude's sessions do; a cut (`abort`) ends its turn, as a quit does, unless
 * its call outlives the abort (`outlivesAbort`), as a tool that takes none does.
 */
function watchingCrewmate(outlivesAbort = false) {
  const crewmate = fakeCrewmate();
  let cut = () => {};
  crewmate.stopSafely = (stop) =>
    new Promise((resolve) => {
      if (!crewmate.isStreaming()) {
        resolve("stopped");
        return;
      }
      stop?.waiting?.([{ callId: "toolu_watch", toolName: "Bash" }]);
      stop?.signal?.addEventListener("abort", () => resolve("withdrawn"), { once: true });
      cut = () => {
        resolve("stopped");
        crewmate.finishPrompt();
      };
    });
  const abort = crewmate.abort;
  crewmate.abort = async (failure?: string) => {
    await abort(failure);
    if (!outlivesAbort) cut();
  };
  return crewmate;
}

async function watcherAndIdleTask(outlivesAbort = false) {
  const watcher = watchingCrewmate(outlivesAbort);
  const notes = fakeCrewmate();
  const h = setup(watcher, { crewmates: [notes] });
  const watching = await h.supervisor.intake.commission({
    title: WATCHER,
    intent: intentOf("watch the checks"),
  });
  await tick();
  const idle = await h.supervisor.intake.commission({
    title: "Release notes",
    intent: intentOf("write the notes"),
  });
  await tick();
  // The release notes' turn ends: that task is idle when the update starts.
  notes.finishPrompt();
  await tick();
  expect(notes.promptCalls).toHaveLength(1);
  // The crew's work for an update, wired as services.ts wires it: its feed says when the limit let it go.
  const work: CrewWorkForUpdate = {
    save: (options) => h.supervisor.updates.saveForUpdate(options),
    release: () => h.supervisor.updates.releaseUpdate(),
    resuming: () => h.supervisor.updates.resumingAfterUpdate(),
  };
  const fed: Said[] = [];
  // The app's own save, as the Mac updater asks it.
  const saving = createUpdateSaving(sayingLetGo(work, (fact) => fed.push(fact)));
  const resumedRows = () =>
    h.inbox
      .allFor(watching.taskId)
      .filter((row) => row.facts?.kind === "turn-resumed")
      .map((row) => row.facts);
  const feedLines = () => fed.map((fact) => saidLine(fact).text);
  return { h, watcher, notes, idle, work, saving, resumedRows, feedLines };
}

describe("an update whose save waits on a call that never ends", () => {
  it("lets the update go at 30 minutes, naming the task, and the idle task gets its turn", async () => {
    const { h, watcher, notes, idle, saving, feedLines } = await watcherAndIdleTask();
    let settled: boolean | undefined;
    void saving.save({ target: "1.2" }).then((saved) => {
      settled = saved;
    });
    await tick();
    expect(saving.status()?.tasks).toEqual([WATCHER]);
    // The captain writes to the idle task while the update saves: it waits.
    expect(await h.supervisor.steer.steerCrewmate(idle.taskId, "Add the new keys", "captain")).toBe(
      "recorded-held",
    );

    await vi.advanceTimersByTimeAsync(29 * MINUTE);
    await tick();
    expect(settled).toBeUndefined();
    expect(notes.promptCalls).toHaveLength(1);

    await vi.advanceTimersByTimeAsync(MINUTE);
    await tick();
    expect(settled).toBe(false);
    expect(saving.letGo("1.2")).toEqual({ tasks: [WATCHER] });
    expect(saving.status()).toBeUndefined();
    // The feed says why: the limit let the update go while the watch still ran.
    expect(feedLines()).toEqual([m.updateLetGoFeed({ tasks: WATCHER, minutes: "30" })]);
    // Let go as Update later lets it go: the watch goes on, never cut, and the held words go now.
    expect(watcher.aborts).toEqual([]);
    expect(notes.promptCalls).toHaveLength(2);
    await h.supervisor.disposeAll();
  });

  it("waits on Update now until the limit let that version go, then cuts the turn and keeps its row", async () => {
    const { h, watcher, saving, resumedRows } = await watcherAndIdleTask();
    let settled: boolean | undefined;
    // Update now before any let-go is a plain Update: it saves, and cuts nothing.
    void saving.save({ now: true, target: "1.2" }).then((saved) => {
      settled = saved;
    });
    await tick();
    expect(saving.status()?.tasks).toEqual([WATCHER]);
    expect(watcher.aborts).toEqual([]);
    await vi.advanceTimersByTimeAsync(30 * MINUTE);
    await tick();
    expect(settled).toBe(false);
    expect(saving.letGo("1.2")).toEqual({ tasks: [WATCHER] });
    // The let-go belongs to its version: a newer one is offered with no Update now.
    expect(saving.letGo("1.3")).toBeUndefined();

    const saved = saving.save({ now: true, target: "1.2" });
    await tick();
    expect(watcher.aborts).toHaveLength(1);
    expect(await saved).toBe(true);
    expect(saving.letGo("1.2")).toBeUndefined();
    expect(resumedRows()).toEqual([{ kind: "turn-resumed", stopped: "update" }]);
    expect(h.supervisor.updates.resumingAfterUpdate()).toEqual([WATCHER]);
    await h.supervisor.disposeAll();
  });

  it("waits on Update now for a version its save never let go, and cuts nothing", async () => {
    const { h, watcher, saving } = await watcherAndIdleTask();
    void saving.save({ target: "1.2" });
    await tick();
    await vi.advanceTimersByTimeAsync(30 * MINUTE);
    await tick();
    expect(saving.letGo("1.2")).toEqual({ tasks: [WATCHER] });

    // A newer version came out after the let-go: Update now for it saves as Update does.
    void saving.save({ now: true, target: "1.3" });
    await tick();
    expect(saving.status()?.tasks).toEqual([WATCHER]);
    expect(watcher.aborts).toEqual([]);
    saving.later();
    await tick();
    await h.supervisor.disposeAll();
  });

  // Review INF-8024: Update now waits for a cut call only as a quit does
  // (`QUIT_SETTLE_MS`), even one that outlives its abort, keeps its row, and
  // names no save deadline meanwhile, since only an ordinary save is let go at one.
  it("updates on Update now within the quit's settle time when the cut call outlives its abort", async () => {
    const { h, watcher, saving, resumedRows } = await watcherAndIdleTask(true);
    void saving.save({ target: "1.2" });
    await tick();
    await vi.advanceTimersByTimeAsync(30 * MINUTE);
    await tick();
    expect(saving.letGo("1.2")).toEqual({ tasks: [WATCHER] });

    let settled: boolean | undefined;
    void saving.save({ now: true, target: "1.2" }).then((saved) => {
      settled = saved;
    });
    await tick();
    expect(watcher.aborts).toHaveLength(1);
    expect(saving.status()?.state).toBe("saving");
    expect(saving.status()).not.toHaveProperty("until");
    await vi.advanceTimersByTimeAsync(QUIT_SETTLE_MS);
    await tick();
    expect(settled).toBe(true);
    expect(resumedRows()).toEqual([{ kind: "turn-resumed", stopped: "update" }]);
    await h.supervisor.disposeAll();
  });

  // INF-7992's approved plan, on a Mac whose first mate a command started: the window that
  // installs the update asks the first mate's hold, as app.ts and dispatcher.ts wire them.
  // Its limit lets the update go, the first mate's feed says why, and Update now cuts the turn.
  it("lets the window's update go through the first mate's hold, and its Update now cuts the turn", async () => {
    const { h, watcher, work, resumedRows } = await watcherAndIdleTask();
    const feed = vi.fn();
    const hold = createUpdateHold(work, vi.fn(), feed);
    const viewer: BrowserViewer = { show: () => {}, onGone: () => {} };
    const windowSaving = createUpdateSaving(
      // The window reads its first mate's status on a real interval: these tests fake only timeouts.
      crewWorkHeldThere((step, options) => hold(viewer, step, options), 5),
    );
    let settled: boolean | undefined;
    void windowSaving.save({ target: "1.2" }).then((saved) => {
      settled = saved;
    });
    await tick();
    await vi.waitFor(() => expect(windowSaving.status()?.tasks).toEqual([WATCHER]));
    await vi.advanceTimersByTimeAsync(30 * MINUTE);
    await tick();
    expect(settled).toBe(false);
    expect(windowSaving.letGo("1.2")).toEqual({ tasks: [WATCHER] });
    expect(watcher.aborts).toEqual([]);
    expect(feed).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "firstmate_note",
        text: m.updateLetGoFeed({ tasks: WATCHER, minutes: "30" }),
      }),
    );

    const saved = windowSaving.save({ now: true, target: "1.2" });
    await tick();
    expect(watcher.aborts).toHaveLength(1);
    expect(await saved).toBe(true);
    expect(resumedRows()).toEqual([{ kind: "turn-resumed", stopped: "update" }]);
    expect(h.supervisor.updates.resumingAfterUpdate()).toEqual([WATCHER]);
    await h.supervisor.disposeAll();
  });

  // INF-7992's approved plan: a computer's update by itself its save let go
  // offers Update now on its card, and the host's reply to that press opens
  // Devices to update it with no wait.
  it("answers Update now pressed on a let-go update card with Devices' Update now for that computer", async () => {
    const h = setup(fakeCrewmate());
    const facts: DeviceUpdateNudgeFacts = {
      deviceId: "mac-mini",
      name: "Mac mini",
      other: { app: "0.1.20", takesWork: true, updateBy: "connection" },
      homeApp: "0.1.21",
      letGo: ["Fix the footer"],
    };
    const actions = deviceUpdateActions(facts);
    h.supervisor.cards.hostCards.raiseHostCard({
      id: deviceUpdateCardId("mac-mini"),
      title: deviceUpdateTitle(facts),
      meta: deviceUpdateMeta(facts),
      body: deviceUpdateBody(facts),
      actions,
    });
    const press = actions.find((action) => action.default);
    expect(press?.label).toBe(m.devicesUpdateNow());
    const chosen = h.supervisor.cardActions.act(
      deviceUpdateCardId("mac-mini"),
      String(press?.id),
      "chrome",
    );
    expect(chosen.effect).toEqual({ kind: "open", target: "devices", updateNow: "mac-mini" });
    await h.supervisor.disposeAll();
  });

  it("counts the limit the update panel names from the save's start", async () => {
    const { h, saving } = await watcherAndIdleTask();
    const started = Date.now();
    void saving.save();
    await tick();
    expect(saving.status()?.until).toBe(started + UPDATE_SAVE_LIMIT_MS);
    saving.later();
    await tick();
    await h.supervisor.disposeAll();
  });
});
