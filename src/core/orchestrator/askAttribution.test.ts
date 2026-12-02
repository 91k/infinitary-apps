import { Type } from "typebox";
import { describe, expect, it } from "vitest";
import { boundTool } from "../session/tools";
import { openInMemoryDatabase } from "../storage/db";
import { seedTask } from "../tasks/seedTask";
import type { AutomationOrigin } from "../tasks/taskOrigin";
import { TaskService } from "../tasks/taskService";
import { withAskAttribution } from "./askAttribution";
import { AskCapture, type TurnOrigin } from "./askCapture";

// INF-2010: unrelated work in the same turn must not acquire the captain's
// prototype request. Exercise the shared action boundary, not text matching.
function setup() {
  const db = openInMemoryDatabase();
  const tasks = new TaskService({ db, strict: true });
  seedTask(tasks, { id: "measurement", title: "Measure visible-app latency", status: "idle" });
  seedTask(tasks, { id: "prototype", title: "Prototype You asked treatments", status: "idle" });
  const actedOn: string[] = [];
  const capture = new AskCapture(tasks, (taskId) => actedOn.push(taskId));
  const request = capture.open({
    text: "the \"you asked\" section is helpful, but it's current UI looks odd. something about its font type doesn't feel quite right. have opus prototype a few different treatment for me to decide",
  });
  return { db, tasks, capture, request, actedOn };
}

function deferred() {
  let resolve = () => {};
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

describe("per-action request attribution", () => {
  it("keeps an awaited operational action source-free while another action addresses the read request", async () => {
    const { db, tasks, capture, request, actedOn } = setup();
    const entered = deferred();
    const resume = deferred();
    const tool = withAskAttribution(
      boundTool({
        name: "spawn_crewmate",
        label: "Spawn",
        description: "Start work",
        parameters: Type.Object({ task: Type.String() }),
        run: async ({ task }) => {
          if (task === "measurement") {
            entered.resolve();
            await resume.promise;
          }
          capture.attach(task, "spawn_crewmate");
          return { text: "started" };
        },
      }),
      capture,
      (id) => id === request.id,
    );
    let operational: Promise<unknown> | undefined;
    try {
      operational = tool.run({ task: "measurement", ask_id: "" });
      await entered.promise;
      await tool.run({ task: "prototype", ask_id: request.id });
      resume.resolve();
      await operational;
      expect(tasks.capture.asksFor("measurement")).toEqual([]);
      expect(tasks.capture.asksFor("prototype").map((ask) => ask.id)).toEqual([request.id]);
      expect(actedOn).toEqual(["prototype", "measurement"]);
      expect(capture.current()?.id).toBe(request.id);
    } finally {
      resume.resolve();
      await operational?.catch(() => {});
      db.close();
    }
  });

  it("pins the default read request before an await and restores it after a failed unrelated action", async () => {
    const { db, tasks, capture, request } = setup();
    const entered = deferred();
    const resume = deferred();
    const tool = withAskAttribution(
      boundTool({
        name: "steer_crewmate",
        label: "Steer",
        description: "Guide work",
        parameters: Type.Object({ fail: Type.Optional(Type.Boolean()) }),
        run: async ({ fail }) => {
          if (fail) {
            expect(capture.current()).toBeUndefined();
            throw new Error("start refused");
          }
          entered.resolve();
          await resume.promise;
          capture.attach("prototype", "steer_crewmate");
          return { text: "guided" };
        },
      }),
      capture,
      (id) => id === request.id,
    );
    let action: Promise<unknown> | undefined;
    try {
      await expect(tool.run({ ask_id: "", fail: true })).rejects.toThrow("start refused");
      expect(capture.current()?.id).toBe(request.id);
      action = tool.run({});
      await entered.promise;
      capture.select(undefined); // A read witness changes the turn while this action awaits.
      resume.resolve();
      await action;
      expect(tasks.capture.asksFor("prototype").map((ask) => ask.id)).toEqual([request.id]);
      expect(capture.current()).toBeUndefined();
    } finally {
      resume.resolve();
      await action?.catch(() => {});
      db.close();
    }
  });

  it("refuses an unread message before running the action", async () => {
    const { db, capture } = setup();
    let ran = false;
    const unread = capture.open({ text: "is this a bug?" });
    const tool = withAskAttribution(
      boundTool({
        name: "create_task",
        label: "File",
        description: "Record work",
        parameters: Type.Object({}),
        run: async () => {
          ran = true;
          return { text: "filed" };
        },
      }),
      capture,
      () => false,
    );
    try {
      expect(() => tool.run({ ask_id: unread.id })).toThrow("this turn has read");
      expect(ran).toBe(false);
    } finally {
      db.close();
    }
  });

  // INF-6115: a card or reply made with a named ask_id is recorded for that
  // message alone, never for every message the turn read; INF-6769: one
  // answer naming several messages is recorded for each of them.
  it("names the messages an action's ask_id named, and none when it named none", async () => {
    const { db, capture, request } = setup();
    const other = capture.open({ text: "and the phone layout?" });
    const named: (readonly string[])[] = [];
    const tool = withAskAttribution(
      boundTool({
        name: "emit_card",
        label: "Card",
        description: "Show a card",
        parameters: Type.Object({}),
        run: async () => {
          named.push(capture.namedAsks());
          return { text: "shown" };
        },
      }),
      capture,
      (id) => id === request.id || id === other.id,
    );
    try {
      await tool.run({ ask_id: request.id });
      await tool.run({});
      await tool.run({ ask_id: "" });
      await tool.run({ ask_id: [request.id, other.id] });
      expect(named).toEqual([[request.id], [], [], [request.id, other.id]]);
    } finally {
      db.close();
    }
  });
});

// INF-8162's rule, from the goal "keeps that run as its saved origin even
// when a message of the captain's is still open in the same turn, or the
// start is refused until the first mate names which one the work answers":
// work filed in a turn that read an automation's run keeps a run it names,
// takes a captain's message only when it names it, and the host never picks
// between them. A card choice keeps the core's ask_id line: named beside a
// message, the message is the work's source. Checked in every combination of
// what a filing names and what its turn read from up to two runs, one card
// choice and one message, so no seed is needed.
describe("a filing's one source", () => {
  const intake: AutomationOrigin = {
    kind: "automation",
    ruleId: "91e2cfe0",
    name: "Outside intake",
    run: 1277,
  };
  const audit: AutomationOrigin = {
    kind: "automation",
    ruleId: "r-audit",
    name: "Nightly session audit",
    run: 88,
  };
  // The names `origin` takes for each run: its rule's id, and that id and its number.
  const ran = (run: AutomationOrigin): TurnOrigin => ({
    origin: run,
    refs: [run.ruleId, `${run.ruleId}#${run.run}`],
  });
  const click: TurnOrigin = {
    origin: {
      kind: "chose",
      cardId: "card-intake-plan",
      card: "Plan the meter's wake-up check",
      choice: "Start it",
    },
    refs: ["card-intake-plan"],
  };
  const names: Record<string, AutomationOrigin> = {
    "91e2cfe0#1277": intake,
    "91e2cfe0": intake,
    "r-audit#88": audit,
  };

  it("keeps a named run, takes a message only by name, and never picks between them", async () => {
    const db = openInMemoryDatabase();
    const tasks = new TaskService({ db, strict: true });
    let read: TurnOrigin[] = [];
    const capture = new AskCapture(tasks, undefined, () => read);
    let cases = 0;
    try {
      for (const name of ["spawn_crewmate", "create_task"])
        for (const sources of [
          [],
          [ran(intake)],
          [ran(audit)],
          [ran(intake), ran(audit)],
          [click],
          [ran(intake), click],
          [ran(audit), click],
          [ran(intake), ran(audit), click],
        ])
          for (const messageRead of [false, true])
            for (const asks of ["omitted", "empty", "message", "list"] as const)
              for (const origin of [
                undefined,
                "",
                "91e2cfe0#1277",
                "91e2cfe0",
                "r-audit#88",
                "card-intake-plan",
              ]) {
                cases += 1;
                const taskId = `case-${cases}`;
                const message = capture.open({
                  text: "where are we on supporting antigravity as first mate seat?",
                });
                capture.select(messageRead ? message.id : undefined);
                read = sources;
                const tool = withAskAttribution(
                  boundTool({
                    name,
                    label: "File",
                    description: "File or start work",
                    parameters: Type.Object({}),
                    run: async () => {
                      seedTask(tasks, {
                        id: taskId,
                        title: "Outside intake round",
                        status: "idle",
                      });
                      capture.attach(taskId, name, true);
                      return { text: "filed" };
                    },
                  }),
                  capture,
                  (id) => messageRead && id === message.id,
                );
                const askId = {
                  omitted: undefined,
                  empty: "",
                  message: message.id,
                  list: [message.id],
                }[asks];
                let refused = false;
                try {
                  await tool.run({
                    ...(askId !== undefined ? { ask_id: askId } : {}),
                    ...(origin !== undefined ? { origin } : {}),
                  });
                } catch {
                  refused = true;
                }
                const runs = sources.flatMap(({ origin: one }) =>
                  one.kind === "automation" ? [one] : [],
                );
                const label = `${name}, read ${sources.map(({ refs }) => refs[0]).join("+") || "nothing"}, message read ${messageRead}, ask_id ${asks}, origin ${origin}`;
                const filed = tasks.get(taskId) !== undefined;
                const attached = tasks.capture.asksFor(taskId).some((ask) => ask.id === message.id);
                const saved = tasks.capture.savedOrigin(taskId);
                const kept = tasks.capture.automationStart(taskId);
                const namedMessage = asks === "message" || asks === "list";
                const namedRun = origin ? runs.find((run) => run === names[origin]) : undefined;
                const namedClick = origin === "card-intake-plan" && sources.includes(click);
                expect(filed, label).toBe(!refused);
                expect(attached && saved !== undefined, label).toBe(false);
                if (runs.length > 0) expect(!attached || namedMessage, label).toBe(true);
                if (filed && namedRun)
                  expect({ ruleId: kept?.ruleId, run: kept?.run, attached }, label).toEqual({
                    ruleId: namedRun.ruleId,
                    run: namedRun.run,
                    attached: false,
                  });
                if (filed && runs.length === 1 && !attached && !namedClick)
                  expect(kept?.ruleId, label).toBe(runs[0]?.ruleId);
                if (namedRun && namedMessage) expect(refused, label).toBe(true);
                if (
                  (namedMessage && messageRead && !origin) ||
                  (namedRun && !namedMessage) ||
                  (namedClick && (!namedMessage || messageRead))
                )
                  expect(filed, label).toBe(true);
                if (namedClick && namedMessage && messageRead) expect(attached, label).toBe(true);
                if (namedClick && !namedMessage) expect(saved, label).toEqual(click.origin);
                if (runs.length > 0 && messageRead && asks === "omitted" && !origin)
                  expect(refused, label).toBe(true);
                if (sources.length === 0 && messageRead && asks === "omitted" && !origin)
                  expect(attached, label).toBe(true);
              }
      expect(cases).toBe(768);
    } finally {
      db.close();
    }
  });
});
