import { ObserveService } from "@core/observe/observeService";
import { appPathsFor } from "@core/paths";
import { DecisionStore } from "@core/storage/decisionStore";
import { SettingsStore } from "@core/storage/settingsStore";
import { UsageStore } from "@core/storage/usageStore";
import { seedTask } from "@core/tasks/seedTask";
import { TaskService } from "@core/tasks/taskService";
import { RepoRegistry } from "@core/workspace/repoRegistry";
import { freshDatabase } from "./database";
import { seedClosedReadings } from "./scaleLooks";
import { scaleMeter } from "./scaleWork";
import { scratchDir } from "./scratchDirs";
import { seedOutsideCensus } from "./statementCheck";

/** One task in this many still works on something, with the reviewer that reads it. */
const OPEN_EVERY = 20;
/** Tasks seeded per transaction. A turn between two lets their statements go. */
const SEED_BATCH = 200;

/**
 * The open Observe pane's read, which it repeats every two seconds: the whole
 * task record, each task with its usage and the routing decision that chose
 * its model. A record of any size holds the same share of open work, since a
 * session of each kind takes its own number of rows, and its tasks come from
 * a service that kept none of them.
 */
export async function measureObserve(count: number) {
  const db = freshDatabase();
  try {
    const seeding = new TaskService({ db, strict: true });
    const usage = new UsageStore(db);
    const decisions = new DecisionStore(db);
    const seed = (index: number) => {
      const id = `work-${index}`;
      const place = index % OPEN_EVERY;
      const reviewer = place === 1;
      seedTask(seeding, {
        id,
        title: `Work ${index}`,
        status: "idle",
        ...(reviewer
          ? { parentId: `work-${index - 1}`, shape: { kind: "review", deliverable: "answer" } }
          : {}),
      });
      seedClosedReadings(usage, id, Date.now());
      decisions.recordRouting({
        taskId: id,
        provider: "fm-mock",
        model: "mock-1",
        bucket: "high",
        rule: "R4",
        served: "high",
        reasons: ["The work named no model."],
      });
      if (place > 1) seeding.close(id, { status: "done", reason: "merged", actor: "host" });
    };
    for (let start = 0; start < count; start += SEED_BATCH) {
      await new Promise((resolve) => setImmediate(resolve));
      seedOutsideCensus(
        db,
        db.transaction(() => {
          for (let index = start; index < Math.min(start + SEED_BATCH, count); index += 1)
            seed(index);
        }),
      );
    }
    const observe = new ObserveService({
      enabled: true,
      db,
      tasks: new TaskService({ db, strict: true }),
      settings: new SettingsStore(db),
      repos: new RepoRegistry(db, appPathsFor(scratchDir("infinitary-scale-observe-")).fleetDir),
    });
    const { measure, payload, readings } = scaleMeter(db);
    await measure("Observe pane's list", async () => {
      const sessions = await observe.list();
      payload(sessions);
      // The first mate's row, which reads no task, is the same one at any size.
      return sessions.length - 1;
    });
    return readings;
  } finally {
    db.close();
  }
}
