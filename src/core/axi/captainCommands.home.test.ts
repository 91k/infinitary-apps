import type { TaskView } from "@shared/tasks";
import { describe, expect, it } from "vitest";
import { type CaptainConnection, captainAxi } from "./captainCommands";

/**
 * INF-7344's approved plan: the app's status command counts working the way
 * the Tasks list does, leaving out a task that rests on someone outside or on
 * the captain's own put-off ("waits on a clock should count. my own put off
 * should not"), and names each rest's count apart. Driven through the
 * command's home view on a board the app's own read answers.
 */

function task(id: string, workPosture: TaskView["workPosture"]): TaskView {
  return {
    id,
    key: `INF-${id}`,
    title: `Task ${id}`,
    projectId: "p",
    kind: "work",
    status: "active",
    activity: "idle",
    requiredAction: null,
    waitingCardId: null,
    minimizedCardId: null,
    captainWait: null,
    startPolicy: "when-ready",
    startAttempt: null,
    workPosture,
  } as unknown as TaskView;
}

function connectionWith(tasks: TaskView[]): CaptainConnection {
  const values: Record<string, unknown> = {
    "inf:cards:list": [],
    "inf:tasks:board": { tasks, projects: [] },
    "inf:crew:counts": { working: 0, idle: 0, queued: 0 },
    "inf:quota:snapshot": { providers: [] },
  };
  return {
    call: async (_command, _op, input) => ({
      kind: "answer",
      answer: { data: { value: values[(input as { channel: string }).channel] } },
    }),
  } as CaptainConnection;
}

describe("the status command's task counts", () => {
  it("counts moving work and a clock wait as working, and names each rest apart", async () => {
    const connection = connectionWith([
      task("1", { state: "active", reason: "turn" }),
      task("2", { state: "idle", reason: "timed-wait", putOff: "date" }),
      task("3", { state: "idle", reason: "checks", maintainers: true }),
      task("4", { state: "idle", reason: "inactive", outside: "the caterer" }),
      task("5", { state: "idle", reason: "captain", putOff: "word" }),
    ]);
    const home = (await captainAxi("0.0.0", async () => connection).home(connection)) as Record<
      string,
      unknown
    >;
    expect(home.tasks).toBe(
      "0 waiting on you · 2 working · 2 waiting on others · 1 put off by you · 0 queued · 0 in the backlog · 0 done this week",
    );
    expect(home.working).toEqual([
      { key: "INF-1", title: "Task 1", activity: "idle" },
      { key: "INF-2", title: "Task 2", activity: "idle" },
    ]);
  });
});
