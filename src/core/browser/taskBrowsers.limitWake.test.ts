import { describe, expect, it } from "vitest";
import { harness } from "../../../tests/helpers/taskBrowserStandIn";
import { TASK_BROWSER_IDLE_MS } from "./taskBrowsers";

/**
 * A crewmate's open refused at the four-browser limit is told it "opens once
 * one of them closes" (INF-7971's report): whichever way a browser on that
 * computer stops, the refused task's crewmate is woken once to open it again.
 */

const REFUSAL =
  "Four task browsers are already open on this computer, the most it runs at once. This task's opens once one of them closes: try again later, or carry on without it.";

const PAGE = { url: "http://localhost:5173/" };

type Free =
  | "crewmate stops it"
  | "captain presses Stop browser"
  | "its task closes"
  | "idle 30 minutes";

async function fillAndRefuseFifth() {
  const h = harness({ session: "run-1" });
  for (const task of ["t1", "t2", "t3", "t4"]) {
    await h.browsers.forTask(task).navigate(PAGE);
  }
  const fifth = await h.browsers.forTask("t5").navigate(PAGE);
  return { h, fifth };
}

async function free(h: ReturnType<typeof harness>, way: Free): Promise<void> {
  if (way === "crewmate stops it") await h.browsers.forTask("t1").close();
  if (way === "captain presses Stop browser") h.browsers.stopByCaptain("t1");
  if (way === "its task closes") h.browsers.closeTask("t1");
  if (way === "idle 30 minutes") h.fire(TASK_BROWSER_IDLE_MS);
}

describe("a browser open refused at the four-browser limit", () => {
  it("is refused in words that promise the open once one closes", async () => {
    const { h, fifth } = await fillAndRefuseFifth();
    expect(fifth.text).toBe(REFUSAL);
    expect(h.slotFree).toEqual([]);
  });

  for (const way of [
    "crewmate stops it",
    "captain presses Stop browser",
    "its task closes",
    "idle 30 minutes",
  ] as const) {
    it(`wakes its crewmate once a slot frees, and its open then works: ${way}`, async () => {
      const { h } = await fillAndRefuseFifth();
      await free(h, way);
      // Named for the stop: t1's first browser in this run.
      expect(h.slotFree).toEqual([
        { taskId: "t5", free: { once: "browser-slot-free:run-1:t1:1" } },
      ]);
      const again = await h.browsers.forTask("t5").navigate(PAGE);
      expect(again.text).toContain("Opened");
    });
  }

  it("wakes a crewmate refused again at the next stop, not before", async () => {
    const { h } = await fillAndRefuseFifth();
    await h.browsers.forTask("t6").navigate(PAGE);
    h.browsers.stopByCaptain("t1");
    // t5 takes the room first, so t6, woken by the same stop, is refused again.
    await h.browsers.forTask("t5").navigate(PAGE);
    const refusedAgain = await h.browsers.forTask("t6").navigate(PAGE);
    expect(refusedAgain.text).toBe(REFUSAL);
    expect(h.slotFree.map((wake) => wake.taskId)).toEqual(["t5", "t6"]);
    h.browsers.stopByCaptain("t2");
    expect(h.slotFree).toEqual([
      { taskId: "t5", free: { once: "browser-slot-free:run-1:t1:1" } },
      { taskId: "t6", free: { once: "browser-slot-free:run-1:t1:1" } },
      { taskId: "t6", free: { once: "browser-slot-free:run-1:t2:1" } },
    ]);
  });

  it("lets only one of two woken crewmates opening at once take the room", async () => {
    const { h } = await fillAndRefuseFifth();
    await h.browsers.forTask("t6").navigate(PAGE);
    h.browsers.stopByCaptain("t1");
    expect(h.slotFree.map((wake) => wake.taskId)).toEqual(["t5", "t6"]);
    const [fifth, sixth] = await Promise.all([
      h.browsers.forTask("t5").navigate(PAGE),
      h.browsers.forTask("t6").navigate(PAGE),
    ]);
    expect([fifth.text.includes("Opened"), sixth.text]).toEqual([true, REFUSAL]);
    expect(["t2", "t3", "t4", "t5", "t6"].filter((task) => h.browsers.isOpen(task))).toEqual([
      "t2",
      "t3",
      "t4",
      "t5",
    ]);
  });

  it("wakes a crewmate refused while the last room was claimed by a start that then failed", async () => {
    let refuse = false;
    const h = harness({ session: "run-1", refuseOpen: () => refuse });
    for (const task of ["t1", "t2", "t3"]) await h.browsers.forTask(task).navigate(PAGE);
    refuse = true;
    // t4's start claims the last room before t5 asks, then its browser cannot start.
    const [fourth, fifth] = await Promise.all([
      h.browsers.forTask("t4").navigate(PAGE),
      h.browsers.forTask("t5").navigate(PAGE),
    ]);
    expect([fourth.text.includes("Opened"), fifth.text]).toEqual([false, REFUSAL]);
    expect(h.slotFree.map((wake) => wake.taskId)).toEqual(["t5"]);
    refuse = false;
    const again = await h.browsers.forTask("t5").navigate(PAGE);
    expect(again.text).toContain("Opened");
  });

  it("wakes a crewmate when a browser stops the moment another's start becomes open", async () => {
    let stopped = false;
    const h: ReturnType<typeof harness> = harness({
      session: "run-1",
      // As t4's browser is told open, t1 stops: the room it frees must count.
      onChange: (task) => {
        if (task !== "t4" || stopped || !h.browsers.isOpen("t4")) return;
        stopped = true;
        h.browsers.stopByCaptain("t1");
      },
    });
    for (const task of ["t1", "t2", "t3"]) await h.browsers.forTask(task).navigate(PAGE);
    const [fourth, fifth] = await Promise.all([
      h.browsers.forTask("t4").navigate(PAGE),
      h.browsers.forTask("t5").navigate(PAGE),
    ]);
    expect([fourth.text.includes("Opened"), fifth.text]).toEqual([true, REFUSAL]);
    expect(h.slotFree).toEqual([{ taskId: "t5", free: { once: "browser-slot-free:run-1:t1:1" } }]);
  });

  it("wakes nobody when a start fails after the app began to quit", async () => {
    let quitDuringStart = false;
    const h: ReturnType<typeof harness> = harness({
      session: "run-1",
      // t4's browser cannot start, and the app quits while it tries.
      refuseOpen: () => {
        if (!quitDuringStart) return false;
        h.browsers.closeAll();
        return true;
      },
    });
    for (const task of ["t1", "t2", "t3"]) await h.browsers.forTask(task).navigate(PAGE);
    quitDuringStart = true;
    const [fourth, fifth] = await Promise.all([
      h.browsers.forTask("t4").navigate(PAGE),
      h.browsers.forTask("t5").navigate(PAGE),
    ]);
    expect([fourth.text.includes("Opened"), fifth.text]).toEqual([false, REFUSAL]);
    expect(h.slotFree).toEqual([]);
  });

  it("wakes nobody for a refused task that closed before the slot freed", async () => {
    const { h } = await fillAndRefuseFifth();
    h.browsers.closeTask("t5");
    h.browsers.stopByCaptain("t1");
    expect(h.slotFree).toEqual([]);
  });
});
