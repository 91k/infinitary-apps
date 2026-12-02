/**
 * INF-7344's approved plan: a person outside the captain and crew that a
 * crewmate declares through its work wait's `outside: true` holds the task's
 * next move, so its posture names them and the task rests at Working's end.
 * An ordinary owned wait declares nothing outside. Driven through a real
 * CrewSupervisor: the crewmate reports through its own report tool and the
 * test reads the posture the host derives from the kept report.
 */
import { describe, expect, it } from "vitest";
import { endTurn, fakeCrewTimersEachTest } from "../../../tests/helpers/crewHarness";
import { idleLadderHarness, settle } from "../../../tests/helpers/idleLadderHarness";
import type { TaskRecord } from "../storage/taskRecords";

fakeCrewTimersEachTest();

describe("a work wait declared outside", () => {
  const { stopped } = idleLadderHarness();
  const wait = {
    owner: "the caterer",
    end: "their quote arrives",
    observation: "The quote was asked for by email.",
    cheapestWay: "None; only the caterer can send it.",
  };

  /** A stopped crewmate asked for its wait, so its next report is a turn of its own. */
  async function asked() {
    const h = await stopped();
    await h.supervisor.steer.steerCrewmate(h.taskId, "Report who holds the next move.");
    await settle();
    return h;
  }

  it("names the declared owner on the task's posture", async () => {
    const h = await asked();
    h.specs[0]?.onReport?.("Waiting for the caterer's quote.", undefined, {
      workWait: { ...wait, outside: true },
    });
    await endTurn(h.crewmate, h.taskId);
    expect(h.tasks.reportEntries(h.taskId).at(-1)?.declared.workWait).toMatchObject({
      outside: true,
    });
    expect(h.supervisor.postures.workPosture(h.tasks.get(h.taskId) as TaskRecord)).toEqual({
      state: "idle",
      reason: "inactive",
      outside: "the caterer",
    });
  });

  it("declares nothing outside for an owned wait without it", async () => {
    const h = await asked();
    h.specs[0]?.onReport?.("Waiting for the build server.", undefined, { workWait: wait });
    await endTurn(h.crewmate, h.taskId);
    expect(
      h.supervisor.postures.workPosture(h.tasks.get(h.taskId) as TaskRecord),
    ).not.toHaveProperty("outside");
  });
});
