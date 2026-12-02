import type { Card } from "@shared/cards";
import type { DeviceView } from "@shared/devices";
import { deviceUpdateCardId } from "@shared/deviceUpdateNudge";
import { PROTOCOL_VERSION } from "@shared/ipc";
import type { RemoteLoginUpdateOptions } from "@shared/remoteLogin";
import { UPDATE_SAVE_LIMIT_MS, WORK_PROGRESS_ORDER, WORK_SOURCE_ORDER } from "@shared/workUpdate";
import type { WorkDeviceVersion } from "../../src/core/connection/connection";
import { CONTRACT_CHANGES } from "../../src/core/connection/contractChanges";
import type { Computers, ComputersOptions } from "../../src/core/devices/computers";
import {
  DeviceUpdateNudge,
  type DeviceUpdateNudgeOptions,
} from "../../src/core/devices/deviceUpdateNudge";
import { homeAt, stops as sourceStops } from "./computersHome";
import { HOME_APP, stops as releaseStops, world } from "./computerUpdateWorld";
import { fakeCrewmate, setup } from "./crewHarness";
import { removeScratchDirs } from "./scratchDirs";
import { takeLine } from "./traceLine";

/**
 * A computer's update by itself let go at its save's limit, and its card, in
 * this Node process for the browser tests that press it (tests/browser/letGoCard.ts):
 * the home's real `Computers` and update nudge, the nudge raising its card on
 * a real crew's card stack, whose `cardActions.act` answers the window's press
 * as the dispatcher's `inf:cards:act` does. A release goes over the real
 * pairing and connection to a computer's own run (`computerUpdateWorld.ts`); a
 * match to this Mac's source goes over a stand-in connection whose computer
 * restarts on the build it is sent (`computersHome.ts`). Only the crew's save
 * there is stood in: it waits on running work until cut.
 */
type Trace = {
  act: (...args: [string, string, "chrome" | "frame", unknown?, unknown?]) => unknown;
  devices: () => DeviceView[];
  update: (deviceId: string, options?: RemoteLoginUpdateOptions) => Promise<unknown>;
  observed: () => TraceObserved;
  end: () => Promise<void>;
};

export type TraceKind = "release" | "source";

/** What the trace saw on the computer's side: each save's mode, in order, and how it ended. */
export type TraceObserved = {
  /** Each save's `now`, in order: undefined for an ordinary save, true for Update now. */
  saves: (boolean | undefined)[];
  /**
   * What the computer was given: the copy kept there for a release, which the
   * home's own replaces, or each commit it was asked to build for a source match.
   */
  given: string | string[] | null;
  /** Whether the list still says that computer is on another version. */
  behind: boolean;
  /** Whether the card is still up. */
  cardUp: boolean;
};

/** This Mac's commit, and the one the computer runs, on a source match. */
export const HOME_COMMIT = "a".repeat(40);
const OTHER_COMMIT = "b".repeat(40);

/** The running trace and the page it answers, one at a time in this process. */
let current: { page: string; trace: Trace } | undefined;

async function until(holds: () => boolean, what: string, ms = 8_000): Promise<void> {
  const by = Date.now() + ms;
  while (!holds()) {
    if (Date.now() > by) throw new Error(`Timed out waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

/** The save there: the first waits on running work until cut; Update now cuts at once. */
function standInSave(saves: (boolean | undefined)[]): NonNullable<ComputersOptions["pauseTasks"]> {
  // Async, as the crew's own pause is: aborted at the limit, its answer settles
  // after the limit's, so the save is let go rather than taken as Update later.
  return async (_deviceId, { signal, waiting, now }) => {
    saves.push(now);
    if (now) return "saved";
    // A retry that lost Update now ends at once, so the test fails on its mode,
    // not on a save left pending.
    if (saves.length > 1) return "withdrawn";
    return new Promise((resolve) => {
      waiting(["Fix the footer"]);
      signal.addEventListener("abort", () => resolve("withdrawn"), { once: true });
    });
  };
}

/** Starts a trace and answers the card the window shows. */
export async function startTrace(
  page: string,
  kind: TraceKind,
): Promise<{ deviceId: string; card: Card }> {
  if (current?.page === page) await current.trace.end();
  const free = await takeLine();
  let crew: Crew | undefined;
  // Every stop is tried, in order, whatever an earlier one throws, so the helper's
  // run, connection and databases still close; the line is freed for the next
  // page's trace, and only then is the first failure thrown.
  const end = async () => {
    current = undefined;
    const failed: unknown[] = [];
    const attempt = async (step: () => unknown) => {
      try {
        await step();
      } catch (caught) {
        failed.push(caught);
      }
    };
    await attempt(() => crew?.supervisor.disposeAll());
    for (const stop of releaseStops.splice(0).reverse()) await attempt(stop);
    for (const stop of sourceStops.splice(0).reverse()) await attempt(stop);
    // No test file's cleanup runs in this process: the trace removes its own folders,
    // the only ones a command here makes with `scratchDir`.
    await attempt(removeScratchDirs);
    free();
    if (failed.length === 1) throw failed[0];
    if (failed.length > 1)
      throw new AggregateError(failed, "The let-go card trace's cleanup failed");
  };
  try {
    crew = setup(fakeCrewmate());
    const { deviceId, trace } = await (kind === "release" ? release(crew) : source(crew));
    const cards = crew.supervisor.cards;
    const cardId = deviceUpdateCardId(deviceId);
    await until(() => cards.has(cardId), "the let-go card");
    const card = cards.shown(cardId);
    if (!card) throw new Error("The let-go card is not shown");
    current = { page, trace: { ...trace, end } };
    return { deviceId, card };
  } catch (caught) {
    try {
      await end();
    } catch (cleanup) {
      throw new AggregateError([caught, cleanup], "The let-go card trace failed to start");
    }
    throw caught;
  }
}

type Crew = ReturnType<typeof setup>;

/** The crew's own card stack, as the home hands it to the nudge (`homeDevices.ts`). */
function crewCards(crew: Crew): DeviceUpdateNudgeOptions["cards"] {
  const cards = crew.supervisor.cards;
  return {
    raise: (card) => cards.hostCards.raiseHostCard(card),
    withdraw: (id, reason) => cards.hostCards.withdrawHostCard(id, reason),
    has: (id) => cards.has(id),
    chosenAction: (id) => cards.chosenAction(id),
  };
}

/** The window's press and its Devices update, answered as the dispatcher answers them. */
function answers(crew: Crew, computers: Computers) {
  return {
    act: (...args: Parameters<Trace["act"]>) => {
      const chosen = crew.supervisor.cardActions.act(...args);
      crew.supervisor.cards.flushBroadcast();
      return chosen;
    },
    devices: () => computers.list(),
    update: (deviceId: string, options?: RemoteLoginUpdateOptions) => {
      computers.allowSource(deviceId);
      return computers.update(deviceId, options);
    },
  };
}

async function release(crew: Crew) {
  const limits: (() => void)[] = [];
  const saves: (boolean | undefined)[] = [];
  const at = await world({
    kept: true,
    nudge: true,
    cards: crewCards(crew),
    schedule: (ms, run) => {
      if (ms !== UPDATE_SAVE_LIMIT_MS) {
        const timer = setTimeout(run, ms);
        return () => clearTimeout(timer);
      }
      limits.push(run);
      return () => {};
    },
    pauseTasks: standInSave(saves),
  });
  const before = at.start({ appVersion: "0.1.20" });
  // Once that copy is replaced, the computer starts again on the home's version.
  void before.ended.then((ended) => {
    if (ended === "updated") at.start({ appVersion: HOME_APP });
  });
  await until(
    () => limits.length === 1 && saves.length === 1,
    "the update by itself to wait on its save",
  );
  limits[0]?.();
  const cardId = deviceUpdateCardId(at.deviceId);
  return {
    deviceId: at.deviceId,
    trace: {
      ...answers(crew, at.computers),
      observed: () => ({
        saves: [...saves],
        given: at.kept(),
        behind: Boolean(at.view()?.otherVersion),
        cardUp: crew.supervisor.cards.has(cardId),
      }),
    },
  };
}

async function source(crew: Crew) {
  const limits: (() => void)[] = [];
  const saves: (boolean | undefined)[] = [];
  let at: ReturnType<typeof homeAt> | undefined;
  at = homeAt(
    "192.168.65.2",
    { contract: PROTOCOL_VERSION, build: { commit: HOME_COMMIT, source: true } },
    {
      schedule: (ms, run) => {
        if (ms !== UPDATE_SAVE_LIMIT_MS) return at?.clock.schedule(ms, run) ?? (() => {});
        limits.push(run);
        return () => {};
      },
      pauseTasks: standInSave(saves),
    },
  );
  const { connection, computers, deviceId } = at;
  const hello = (commit: string): WorkDeviceVersion => ({
    contract: PROTOCOL_VERSION,
    app: "0.8.6-alpha.16",
    takesWork: true,
    changes: [...CONTRACT_CHANGES.names],
    build: { commit, source: true },
  });
  connection.tell({ deviceId, contact: "in-reach" });
  const built: string[] = [];
  connection.link.ask = async (_deviceId, channel, args) => {
    if (channel === WORK_PROGRESS_ORDER) return { received: 0, state: "building" };
    if (channel !== WORK_SOURCE_ORDER) throw new Error(`The computer was asked ${channel}`);
    built.push((args as { commit: string }[])[0]?.commit ?? "");
    // It restarts on the build, and its hello names this Mac's commit.
    setImmediate(() => connection.tellVersion(deviceId, hello(HOME_COMMIT)));
    return { restarts: true };
  };
  const nudge = new DeviceUpdateNudge({
    devices: () => computers.list(),
    homeApp: () => undefined,
    sourceAllowed: (id) => computers.sourceAllowed(id),
    failedHere: (id) => computers.failedHere(id),
    update: (id) => computers.update(id),
    cards: crewCards(crew),
    broadcastEvent: () => undefined,
  });
  connection.tellVersion(deviceId, hello(OTHER_COMMIT));
  // The captain's earlier Match let it run this Mac's source: it is matched by itself.
  computers.allowSource(deviceId);
  nudge.refresh(deviceId);
  await until(
    () => limits.length === 1 && saves.length === 1,
    "the match by itself to wait on its save",
  );
  limits[0]?.();
  const cardId = deviceUpdateCardId(deviceId);
  return {
    deviceId,
    trace: {
      ...answers(crew, computers),
      observed: () => ({
        saves: [...saves],
        given: [...built],
        behind: Boolean(computers.list().find((device) => device.id === deviceId)?.otherVersion),
        cardUp: crew.supervisor.cards.has(cardId),
      }),
    },
  };
}

function running(page: string): Trace {
  if (current?.page !== page) throw new Error("No let-go card trace is running for this page");
  return current.trace;
}

export const traceAct = (page: string, ...args: Parameters<Trace["act"]>) =>
  running(page).act(...args);
export const traceDevices = (page: string) => running(page).devices();
export const traceUpdate = (page: string, deviceId: string, options?: RemoteLoginUpdateOptions) =>
  running(page).update(deviceId, options);
export const traceObserved = (page: string) => running(page).observed();
export const traceEnd = async (page: string) => {
  if (current?.page === page) await current.trace.end();
};
