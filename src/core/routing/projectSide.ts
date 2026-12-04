import type { ProjectRun, TaskRecord } from "../storage/taskRecordTypes";
import type { PlanSide } from "./accountPolicy";
import type { AccountPool } from "./accountRouter";

/** The slice of the task record a project's plan side is read from. */
export type ProjectTasks = {
  get(id: string): Pick<TaskRecord, "id" | "projectId"> | undefined;
  /** The project's tasks that ran on an account or another computer (`TaskService.ranInProject`). */
  ranInProject(projectId: string): ProjectRun[];
  onChange(listener: () => void): () => void;
};

/**
 * Each project's runs newest first, read once per project and kept until a
 * task changes. Only the asking task's project is read, never every task:
 * a start on another computer asks twice, each after a task write, and
 * listing every task of a long record held the main thread up to 1.4 s.
 */
function newestRuns(tasks: ProjectTasks): (projectId: string) => ProjectRun[] {
  const kept = new Map<string, ProjectRun[]>();
  tasks.onChange(() => kept.clear());
  return (projectId) => {
    const known = kept.get(projectId);
    if (known) return known;
    const at = (task: ProjectRun) => task.startedAt ?? task.createdAt;
    const runs = tasks.ranInProject(projectId).sort((a, b) => at(b) - at(a));
    kept.set(projectId, runs);
    return runs;
  };
}

/**
 * `AccountSelectorOptions.projectAccount` read from the task record
 * (docs/claude-client.md, "Work and personal plans"): the account the
 * project's most recent other task of this provider bound, among those whose
 * client said which side its plan is on. Routing asks once per model of every
 * evaluation, so each project's bound tasks are read once and kept until
 * a task changes; the side itself is read live, since a sign-in can learn it.
 */
export function projectAccounts(
  tasks: ProjectTasks,
  pool: Pick<AccountPool, "list" | "planSideSync">,
): (taskId: string, piProviderId: string) => string | undefined {
  const runs = newestRuns(tasks);
  return (taskId, piProviderId) => {
    const planSide = pool.planSideSync?.bind(pool);
    if (!planSide) return undefined;
    const task = tasks.get(taskId);
    if (!task) return undefined;
    const accounts = new Set(pool.list(piProviderId).map((account) => account.id));
    for (const other of runs(task.projectId)) {
      if (other.id === taskId || !other.accountId || !accounts.has(other.accountId)) continue;
      if (planSide(other.accountId)) return other.accountId;
    }
    return undefined;
  };
}

/** `AccountSelectorOptions.projectSide`: the plan side of the project's account (`projectAccounts`). */
export function projectSides(
  tasks: ProjectTasks,
  pool: Pick<AccountPool, "list" | "planSideSync">,
  accounts = projectAccounts(tasks, pool),
): (taskId: string, piProviderId: string) => PlanSide | undefined {
  return (taskId, piProviderId) => {
    const accountId = accounts(taskId, piProviderId);
    return accountId ? pool.planSideSync?.(accountId) : undefined;
  };
}

/**
 * This Mac's work held on its level's allowance (a `quota-reset` gate)
 * before it started, which `waitsApartOn` says waits because its project's
 * plan side, last run on `fromAccountId`, has no room (docs/claude-client.md,
 * "Work and personal plans"): the work the switch card offers to move across.
 */
export function waitingApart<T extends Pick<TaskRecord, "id" | "startedAt" | "deviceId" | "gate">>(
  open: readonly T[],
  waitsApartOn: (taskId: string, fromAccountId: string) => boolean,
  fromAccountId: string,
): T[] {
  return open.filter(
    (record) =>
      !record.startedAt &&
      !record.deviceId &&
      record.gate?.kind === "quota-reset" &&
      waitsApartOn(record.id, fromAccountId),
  );
}

/**
 * The plan side a project's work keeps to wherever it runs
 * (docs/claude-client.md, "Work and personal plans"): the side of the
 * account its most recent other task ran on, here or on a computer that
 * runs work, among those whose side `sideOf` knows. A task on a computer
 * reads the account it last ran on there. Undefined when none is known, so
 * a computer ranks its accounts as it would with no side. Each project's
 * runs are read once and kept until a task changes; the side is read live.
 */
export function projectSideAnywhere(
  tasks: ProjectTasks,
  sideOf: (task: ProjectRun) => PlanSide | undefined,
): (taskId: string) => PlanSide | undefined {
  const runs = newestRuns(tasks);
  return (taskId) => {
    const task = tasks.get(taskId);
    if (!task) return undefined;
    for (const other of runs(task.projectId)) {
      if (other.id === taskId) continue;
      const side = sideOf(other);
      if (side) return side;
    }
    return undefined;
  };
}
