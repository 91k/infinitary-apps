import type { KeptFilesLength, KeptFilesView } from "@shared/keptFiles";
import type { OutsideReads } from "../integrations/outsideReads";
import type { Ticker } from "../orchestrator/ticker";
import type { PlacedSessions } from "../placed/placedSessions";
import type { WorkDevices } from "../placed/workDevices";
import type { SettingsStore } from "../storage/settingsStore";
import type { WorkspaceService } from "../workspace/workspaceService";
import { ClosedTaskFiles, type ClosedTaskFilesOptions } from "./closedTaskFiles";
import { KeptWorkingFiles, type KeptWorkingFilesOptions } from "./keptWorkingFiles";
import type { LeftoverPrograms } from "./leftoverPrograms";
import { TaskTempFiles, type TaskTempFilesOptions } from "./taskTemp";

/** Settings → General's Keep a closed task's working files, over its passes. */
export type KeptFilesControl = {
  view(): KeptFilesView;
  /** Saves the length, then runs every pass, so a shorter time deletes what it ends at once. */
  setLength(length: KeptFilesLength): Promise<KeptFilesView>;
  /** Deletes every kept file for good (Remove, and a purge). */
  removeAll(): Promise<KeptFilesView>;
  /** The Kept working files folder on this computer. */
  folder(): string;
};

/** Home wiring for what a closed task leaves on disk (docs/task-retention.md); each owner keeps its own passes. */
export function startHomeTaskFiles({
  paths,
  tasks,
  placed,
  workspace,
  leftoverPrograms,
  workDevices,
  ticker,
  settings,
  outsideReads,
}: {
  paths: ClosedTaskFilesOptions["paths"] & KeptWorkingFilesOptions["paths"];
  tasks: ClosedTaskFilesOptions["tasks"] & TaskTempFilesOptions["tasks"];
  placed: Pick<PlacedSessions, "removeClosedTaskFiles" | "removeClosedTaskTemp">;
  workspace: Pick<WorkspaceService, "deleteInBackground">;
  leftoverPrograms: Pick<LeftoverPrograms, "settled">;
  workDevices: Pick<WorkDevices, "onWorkDevice" | "inReach">;
  ticker: Pick<Ticker, "now" | "register">;
  settings: Pick<SettingsStore, "getKeptFilesLength" | "setKeptFilesLength">;
  outsideReads: Pick<OutsideReads, "filesOf" | "removed">;
}): KeptFilesControl {
  // Kept working files: while the person keeps them longer than a week the
  // two passes below move them apart instead of deleting them, and this
  // pass deletes them once the chosen time after each close ends.
  const kept = new KeptWorkingFiles({
    paths,
    tasks,
    length: () => settings.getKeptFilesLength(),
    outside: outsideReads,
    deleteInBackground: (dir) => workspace.deleteInBackground(dir),
    now: ticker.now,
  });
  void kept.sweep();
  ticker.register("kept-working-files", 60 * 60 * 1000, () => kept.sweep());
  // A closed task's leftover files go a week after its close, unless a live
  // task builds on it, was filed from it or waits on it
  // (docs/task-retention.md): pass now, at each close or renewed contact,
  // and hourly so a running app crosses the week without another close.
  const closedTaskFiles = new ClosedTaskFiles({
    paths,
    tasks,
    placed: {
      inReach: (deviceId) => workDevices.inReach(deviceId),
      remove: (record) => placed.removeClosedTaskFiles(record),
    },
    deleteInBackground: (dir) => workspace.deleteInBackground(dir),
    now: ticker.now,
    keep: kept,
  });
  closedTaskFiles.watch();
  void closedTaskFiles.sweep();
  workDevices.onWorkDevice((contact) => {
    if (contact.contact === "in-reach") void closedTaskFiles.sweep();
  });
  ticker.register("closed-task-files", 60 * 60 * 1000, () => closedTaskFiles.sweep());
  // A provisioned temporary folder goes at the close, not after a week, and
  // a removal that could not finish is tried again on the same clocks.
  const taskTempFiles = new TaskTempFiles({
    paths,
    tasks,
    removePlaced: async (record) => {
      const result = await placed.removeClosedTaskTemp(record);
      if (result.status === "removed") return { status: "removed", bytes: result.bytes };
      if (result.status === "pending") {
        return {
          status: "pending",
          bytes: 0,
          reason: result.reason ?? "safe removal is uncertain",
        };
      }
      return { status: "absent", bytes: 0 };
    },
    leftoversSettled: (taskId) => leftoverPrograms.settled(taskId),
    deleteInBackground: (dir) => workspace.deleteInBackground(dir),
    now: ticker.now,
    keep: kept,
  });
  taskTempFiles.watch();
  void taskTempFiles.sweep();
  workDevices.onWorkDevice((contact) => {
    if (contact.contact === "in-reach") void taskTempFiles.sweep();
  });
  ticker.register("task-temp-files", 60 * 60 * 1000, () => taskTempFiles.sweep());
  return {
    view: () => kept.view(),
    setLength: async (length) => {
      settings.setKeptFilesLength(length);
      await Promise.all([kept.sweep(), closedTaskFiles.sweep(), taskTempFiles.sweep()]);
      return kept.view();
    },
    removeAll: async () => {
      await kept.removeAll();
      return kept.view();
    },
    folder: () => kept.folder(),
  };
}
