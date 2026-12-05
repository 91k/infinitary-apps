import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { Type } from "typebox";
import { describe, expect, it, vi } from "vitest";
import { model, placed, sessionHostHooks, TASK } from "../../../tests/helpers/sessionHostWorld";
import { crewmateTool } from "../session/tools";
import { changeRecoveryCheck } from "../session/workRecovery";
import { PlacedTasks } from "./placedTasks";

// Intent: INF-7442 reproduced a computer that runs work, stopping while a
// crewmate's tool call was in flight, keeping its link to the home open (the
// home kept placing work on it while every order was refused) and never
// finishing its stop. A stopping computer tells the home it is leaving and
// closes its link at once, and a tool call that ignores the stop holds the
// run no longer than its fixed limit.
vi.setConfig({ testTimeout: 60_000 });

sessionHostHooks();

/** Well under the stop's own limit: a stop this slow waited on the tool call. */
const PROMPT_MS = 5_000;

/** Every file's text under a folder, joined. */
const readTree = (dir: string): string =>
  readdirSync(dir)
    .map((name) => {
      const path = join(dir, name);
      return statSync(path).isDirectory() ? readTree(path) : readFileSync(path, "utf8");
    })
    .join("\n");

/** True once the promise settles, false if it is still pending after `ms`. */
const settlesWithin = (promise: Promise<unknown>, ms: number) =>
  new Promise<boolean>((resolve) => {
    const timer = setTimeout(() => resolve(false), ms);
    const done = () => {
      clearTimeout(timer);
      resolve(true);
    };
    promise.then(done, done);
  });

describe("a computer that runs work, stopping while a crewmate's tool call is in flight", () => {
  it("leaves the home and finishes its stop while the home holds the tool's request", async () => {
    const at = await placed();
    await at.open();
    const report = at.home.hold("inf:work:report");
    model([{ tools: [{ name: "report", args: { text: "Held at the home." } }] }]);
    await at.order("inf:session:prompt", [{ orderId: "rows:1", task: TASK, text: "Go." }]);
    await report.reached;

    const stopping = at.stopComputer();
    try {
      await expect.poll(() => at.connection().welcomedNow().work).not.toContain(at.deviceId);
      expect(await settlesWithin(stopping, PROMPT_MS), "the stop finished").toBe(true);
      // The report was sent before the stop: the crewmate reads that the home
      // may have done it, never that it went unanswered.
      const record = readTree(join(at.dataDir, "tasks"));
      expect(record).toContain(
        `the change may already be done. ${changeRecoveryCheck("inf:work:report")}`,
      );
      expect(record).not.toContain("so the request ended unanswered");
    } finally {
      report.open();
      await stopping;
    }
  });

  it("finishes its stop when a tool asks the home only after the stop began", async () => {
    let release!: () => void;
    const released = new Promise<void>((resolve) => {
      release = resolve;
    });
    let started!: () => void;
    const running = new Promise<void>((resolve) => {
      started = resolve;
    });
    // A tool in a step of its own when the stop begins, which asks the home
    // only once the conversation has recorded its interrupted end.
    const late = crewmateTool({
      name: "late",
      label: "Late",
      description: "Work here, then tell the home.",
      parameters: Type.Object({}),
      bind: (delegate) => {
        const onProgress = delegate.onProgress;
        if (!onProgress) return undefined;
        return async () => {
          started();
          await released;
          await onProgress("Told late.");
          return { text: "Done." };
        };
      },
    });
    const at = await placed({ tools: [late] });
    await at.open();
    model([{ tools: [{ name: "late", args: {} }] }]);
    await at.order("inf:session:prompt", [{ orderId: "rows:1", task: TASK, text: "Go." }]);
    await running;

    const tasks = new PlacedTasks(at.dataDir);
    const stopping = at.stopComputer();
    try {
      await expect
        .poll(() => tasks.outbox(TASK, 0).some((record) => record.event.type === "turn_ended"))
        .toBe(true);
      release();
      expect(await settlesWithin(stopping, PROMPT_MS), "the stop finished").toBe(true);
      expect(at.home.effects.some((effect) => effect.channel === "inf:work:progress")).toBe(false);
    } finally {
      release();
      await stopping;
    }
  });

  it("reads events refused by its own stop as the stop's, never as the home's refusal", async () => {
    let release!: () => void;
    const released = new Promise<void>((resolve) => {
      release = resolve;
    });
    // A tool that asks the home nothing, so the turn's events stay the only request in flight.
    const local = crewmateTool({
      name: "local",
      label: "Local",
      description: "Work here only.",
      parameters: Type.Object({}),
      bind: () => async () => {
        await released;
        return { text: "Done." };
      },
    });
    const at = await placed({ tools: [local], letGoMs: 1_000 });
    await at.open();
    const events = at.home.hold("inf:work:events");
    model([{ tools: [{ name: "local", args: {} }] }]);
    await at.order("inf:session:prompt", [{ orderId: "rows:1", task: TASK, text: "Go." }]);
    await events.reached;

    try {
      await at.stopComputer();
      expect(at.logs.filter((line) => line.includes("the home refused"))).toEqual([]);
    } finally {
      release();
      events.open();
    }
  });

  it("ends its run at the limit when a tool call ignores the stop", async () => {
    let release!: () => void;
    const released = new Promise<void>((resolve) => {
      release = resolve;
    });
    let started!: () => void;
    const running = new Promise<void>((resolve) => {
      started = resolve;
    });
    // A tool that hears nothing: neither its signal nor the link's close ends it.
    const stuck = crewmateTool({
      name: "stuck",
      label: "Stuck",
      description: "Run something that never ends.",
      parameters: Type.Object({}),
      bind: () => async () => {
        started();
        await released;
        return { text: "Done." };
      },
    });
    const letGoMs = 1_000;
    const at = await placed({ tools: [stuck], letGoMs });
    await at.open();
    model([{ tools: [{ name: "stuck", args: {} }] }]);
    await at.order("inf:session:prompt", [{ orderId: "rows:1", task: TASK, text: "Go." }]);
    await running;

    // The limit is a timer on the event loop's millisecond clock, which can
    // read a millisecond behind Date.now() when it fires (999 ms for 1,000 on
    // a Linux runner). Timers of one length fire in the order they started, so
    // one started before the stop has fired by the time the limit ends it.
    let limitPassed = false;
    const limit = setTimeout(() => {
      limitPassed = true;
    }, letGoMs);
    const stopping = at.stopComputer();
    try {
      await expect.poll(() => at.connection().welcomedNow().work).not.toContain(at.deviceId);
      expect(await settlesWithin(stopping, letGoMs + PROMPT_MS), "the stop finished").toBe(true);
      expect(limitPassed, "the stop held the run until its limit").toBe(true);
    } finally {
      clearTimeout(limit);
      release();
      await stopping;
    }
  });
});
