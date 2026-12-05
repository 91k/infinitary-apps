import type { BatchChange, BatchControl, BatchRecord } from "@shared/batches";
import { describe, expect, it } from "vitest";
import { failed, passed, REPO, running, setup } from "../../../tests/helpers/batchesHarness";

// Intent: the captain's ask for manual control of their batches and their answer on Stop ("Close
// it: changes go back in line, paused"), as the approved plan writes its three rules:
// 1. While new batches are paused, no batch forms, and no change waiting in line joins one, except
//    a held batch's own approved fix, which still joins its held batch.
// 2. Start now forms a batch only when no batch is open.
// 3. A stopped batch never merges at the stopped version, and its changes go back to the front of
//    the line in their order, each with its approval.
// 4. The app cancels a batch's running checks only at a version the captain stopped, after its
//    pull request read closed, and once for each stop (part 2 of the plan).
// Each case is a seeded sequence of what the captain, the host and the app's passes do, applied
// to the real Batches service; the rules are checked after every step.

const HOUR = 60 * 60 * 1000;
const CASES = 20;
const STEPS = 30;
const SEED = 0x8493;

/** A small seeded generator (mulberry32), so every run tries the same sequences. */
function random(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

const CHANGES: BatchChange[] = [
  ["parser", "fix(parser): read dates with a time zone"],
  ["export", "feat(export): add a CSV export"],
  ["legend", "fix(chart): keep the legend inside the chart"],
  ["axis", "fix(chart): label the time axis in local time"],
  ["cache", "perf(cache): keep the last report in memory"],
].map(([name, title], index) => ({
  taskId: `t-${name}`,
  branch: `fm/task-${name}`,
  head: `${(index + 1).toString(16)}`.repeat(40),
  title: title as string,
  body: `- ${title}`,
  at: (index + 1) * 1_000,
}));

type Step =
  | { kind: "approve"; change: BatchChange }
  | { kind: "withdraw"; change: BatchChange }
  | { kind: "advance"; ms: number }
  | { kind: "pass" }
  | { kind: "checks"; state: "running" | "passed" | "failed" }
  | { kind: "ready" }
  | { kind: "restart" }
  | { kind: "control"; control: BatchControl["control"]; stale: boolean };

function stepOf(next: () => number, unapproved: BatchChange[]): Step {
  const roll = next();
  if (roll < 0.14 && unapproved.length)
    return {
      kind: "approve",
      change: unapproved[Math.floor(next() * unapproved.length)] as BatchChange,
    };
  // An approval ends, as when its task closes: the change leaves the line or its batch.
  const approved = CHANGES.filter((change) => !unapproved.includes(change));
  if (roll < 0.18 && approved.length)
    return {
      kind: "withdraw",
      change: approved[Math.floor(next() * approved.length)] as BatchChange,
    };
  if (roll < 0.24) return { kind: "advance", ms: Math.floor(next() * 4) * HOUR };
  if (roll < 0.4) return { kind: "pass" };
  if (roll < 0.5) {
    const states = ["running", "passed", "failed"] as const;
    return { kind: "checks", state: states[Math.floor(next() * 3)] as (typeof states)[number] };
  }
  if (roll < 0.56) return { kind: "ready" };
  if (roll < 0.6) return { kind: "restart" };
  const controls = ["start-now", "pause", "resume", "stop"] as const;
  return {
    kind: "control",
    control: controls[Math.floor(next() * 4)] as (typeof controls)[number],
    stale: next() < 0.15,
  };
}

/**
 * Rule 1 from `from` to `to`, while `from` was paused: no batch formed, and the open batch,
 * if any, carries none but its own changes.
 */
function notJoined(from: BatchRecord, to: BatchRecord, where: string) {
  if (!from.paused) return;
  if (!from.open) {
    expect(to.open, where).toBeUndefined();
    return;
  }
  const own = new Set(from.open.members.map((member) => member.taskId));
  for (const member of to.open?.members ?? []) expect(own.has(member.taskId), where).toBe(true);
}

async function runCase(seed: number) {
  const next = random(seed);
  const home = setup(undefined, {
    moreBranchNames: Array.from({ length: STEPS }, (_, n) => `infinitary-batch/p${seed}-${n}`),
  });
  home.repos.configure(REPO, { batchGap: 180 });
  const unapproved = [...CHANGES];
  /** Every version the captain stopped. */
  const stopped = new Set<string>();
  /** How many Stops the app answered without a refusal. */
  let stops = 0;
  const trail: Step[] = [];
  for (let n = 0; n < STEPS; n++) {
    const step = stepOf(next, unapproved);
    trail.push(step);
    // A pass an approval or a control asked for runs first, so the step starts from a settled
    // record; rule 1 holds across that pass too.
    const unsettled = structuredClone(home.record());
    await home.pass();
    const settled = home.record();
    const settling = `seed ${seed}, settling pass before step ${n}: ${JSON.stringify(trail)}`;
    notJoined(unsettled, settled, settling);
    const before = structuredClone(settled);
    const approvalsBefore = new Map(home.approvals);
    let answer: unknown = "none";
    switch (step.kind) {
      case "approve":
        unapproved.splice(unapproved.indexOf(step.change), 1);
        await home.approve(step.change);
        break;
      case "withdraw":
        unapproved.push(step.change);
        home.approvals.delete(step.change.taskId);
        await home.batches.withdraw(REPO, step.change.taskId);
        break;
      case "advance":
        home.advance(step.ms);
        break;
      case "pass":
        await home.pass();
        break;
      case "checks":
        home.host.report([
          step.state === "running"
            ? running("build")
            : step.state === "passed"
              ? passed("build")
              : failed("build"),
        ]);
        break;
      case "ready":
        home.host.ready("clean");
        break;
      case "restart":
        await home.restart();
        break;
      case "control": {
        const control: BatchControl =
          step.control === "stop"
            ? {
                control: "stop",
                head: step.stale
                  ? (CHANGES[0]?.head as string)
                  : (before.open?.head ?? "0".repeat(40)),
              }
            : { control: step.control };
        answer = await home.batches.control(REPO, control);
        // A resume starts a pass of its own; let it finish before the rules are read.
        await home.pass();
        break;
      }
    }
    const after = home.record();
    const where = `seed ${seed}, step ${n}: ${JSON.stringify(trail)}`;

    // Rule 1: while paused, no batch forms and the line joins none - but by the captain's own
    // Start now or Resume. No step here approves a held batch's fix, so none joins one.
    const lifts =
      step.kind === "control" && (step.control === "start-now" || step.control === "resume");
    if (!lifts) notJoined(before, after, where);

    // Rule 2: Start now forms only when no batch is open; with one open it is refused and the batch is unchanged.
    if (step.kind === "control" && step.control === "start-now" && before.open) {
      expect(answer, where).toBeDefined();
      expect(after.open?.head, where).toBe(before.open.head);
    }

    // Rule 3: a stopped batch's changes go back first in line in their order, with their approvals.
    if (step.kind === "control" && step.control === "stop" && answer === undefined) {
      const open = before.open;
      expect(open, where).toBeDefined();
      if (!open) continue;
      stopped.add(open.head);
      const members = open.members.map(({ taskId, head }) => ({ taskId, head }));
      expect(
        after.line.slice(0, members.length).map(({ taskId, head }) => ({ taskId, head })),
        where,
      ).toEqual(members);
      for (const member of members)
        expect(home.approvals.get(member.taskId), where).toBe(approvalsBefore.get(member.taskId));
      expect(after.paused, where).toBeDefined();
    }
    // ...and never merges at the stopped version.
    for (const merge of home.host.merges) expect(stopped.has(merge.head), where).toBe(false);

    // Rule 4: every cancel is of a stopped version whose pull request read closed, one per stop.
    if (step.kind === "control" && step.control === "stop" && answer === undefined) stops += 1;
    for (const cancel of home.host.cancels) {
      expect(stopped.has(cancel.head), where).toBe(true);
      expect(cancel.state, where).toBe("closed");
    }
    expect(home.host.cancels.length, where).toBe(stops);
  }
  return { stops: stopped.size };
}

describe("batch controls, across seeded sequences", () => {
  it("never forms a batch while paused, starts one only when none is open, and never merges a stopped version", async () => {
    let stops = 0;
    for (let n = 0; n < CASES; n++) stops += (await runCase(SEED + n)).stops;
    // The sequences reach a successful Stop, so rule 3 is checked on real stops, not vacuously.
    expect(stops).toBeGreaterThan(0);
  });
});
