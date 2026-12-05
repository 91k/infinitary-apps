import { expect, it } from "vitest";
import { openInMemoryDatabase } from "../storage/db";
import { seedTask } from "./seedTask";
import { TaskGraphRefusal } from "./taskGraph";
import { TaskService } from "./taskService";

function installStep(tasks: TaskService) {
  const source = seedTask(tasks, {
    id: "device-link",
    title: "Add the device link to Settings",
    status: "completed",
  });
  tasks.delivery.declareRequiredActions(
    source.id,
    {
      cardId: "card-device-link",
      offerId: "offer-device-link",
      actions: [
        {
          id: "install",
          target: "the Mac mini",
          title: "Install the new version on the Mac mini",
          consequence: "The Mac mini keeps the old device link until the update.",
          instructions: ["Open Infinitary on the Mac mini.", "Choose Update now."],
          criterion: "The Mac mini reports the new version.",
          prerequisites: [],
          completion: { kind: "manual", label: "I installed it" },
        },
      ],
    },
    true,
  );
  const step = tasks.listOpen().find((row) => row.delivery?.captainAction);
  if (!step) throw new Error("The offer filed no required action");
  return step;
}

// INF-8028: taking down a superseded step cancels it and moves its live waits.
it("drops an unconfirmed step without confirming it and moves its wait to the replacement", () => {
  const db = openInMemoryDatabase();
  try {
    const tasks = new TaskService({ db, strict: true });
    const step = installStep(tasks);
    const replacement = seedTask(tasks, {
      id: "device-update",
      title: "Update the Mac mini",
      status: "queued",
    });
    const waiter = seedTask(tasks, {
      id: "test-device-link",
      title: "Check the device link after the update",
      status: "queued",
      blockedBy: [step.id],
    });
    const reason = "The device update task is doing the installation.";

    tasks.dropWithChildren(step.id, { actor: "firstmate", reason, replacedBy: replacement.id });

    expect(tasks.get(step.id)).toMatchObject({
      status: "dropped",
      closedReason: "superseded",
      delivery: { captainAction: { state: "cancelled", completedAt: expect.any(Number) } },
    });
    expect(tasks.timeline(step.id).filter((event) => event.kind === "status")).toMatchObject([
      { data: { status: "dropped", replacedBy: replacement.id, closingSentence: reason } },
    ]);
    expect(tasks.graph.linksFrom(step.id)).toContainEqual(
      expect.objectContaining({ type: "replaced-by", toId: replacement.id }),
    );
    expect(tasks.graph.blockerRefusal(waiter.id)?.tasks.map((row) => row.id)).toEqual([
      replacement.id,
    ]);
  } finally {
    db.close();
  }
});

// INF-8028: done still requires confirmation or a supported check, and a refusal names drop.
it("refuses a done close of an unconfirmed step without writing a close", () => {
  const db = openInMemoryDatabase();
  try {
    const tasks = new TaskService({ db, strict: true });
    const step = installStep(tasks);
    const events = tasks.timeline(step.id);
    const close = () =>
      tasks.close(step.id, { status: "done", reason: "finished", actor: "firstmate" });

    expect(close).toThrow(TaskGraphRefusal);
    expect(close).toThrow(/update_task drop.*replaced_by/);
    expect(tasks.get(step.id)).toEqual(step);
    expect(tasks.timeline(step.id)).toEqual(events);
  } finally {
    db.close();
  }
});
