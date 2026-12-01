import { isRepairAssessment } from "@shared/checkRepair";
import { candidateHead, standingAuthorization } from "../orchestrator/mergeAuthorization";
import { TaskService } from "../tasks/taskService";
import { reviewBuilderOf } from "../tasks/taskView";
import type { BatchesViewSources } from "./view";

/** What `batches.list` reads of each task from the task record (docs/forge.md, "The Batches panel"). */
export function batchTaskSources(
  tasks: TaskService,
): Pick<BatchesViewSources, "task" | "approval" | "review"> {
  return {
    task: (taskId) => {
      const task = tasks.get(taskId);
      return task ? { key: task.key, title: task.title } : undefined;
    },
    approval: (taskId) => {
      const kept = standingAuthorization(tasks.get(taskId)?.delivery);
      return kept ? { head: candidateHead(kept), waits: kept.waiting?.on ?? null } : undefined;
    },
    review: (taskId) =>
      tasks.graph
        .children(taskId)
        .find(
          (child) =>
            !TaskService.isClosed(child) &&
            (reviewBuilderOf(child) === taskId || isRepairAssessment(child.shape)),
        )?.id,
  };
}
