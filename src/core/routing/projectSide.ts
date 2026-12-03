import type { TaskRecord } from "../storage/taskRecordTypes";
import type { PlanSide } from "./accountPolicy";
import type { AccountPool } from "./accountRouter";

type ProjectTask = Pick<TaskRecord, "id" | "projectId" | "accountId" | "createdAt" | "startedAt">;

/** The slice of the task record a project's plan side is read from. */
export type ProjectTasks = {
  get(id: string): ProjectTask | undefined;
  list(): ProjectTask[];
  onChange(listener: () => void): () => void;
};

/**
 * `AccountSelectorOptions.projectAccount` read from the task record
 * (docs/claude-client.md, "Work and personal plans"): the account the
 * project's most recent other task of this provider bound, among those whose
 * client said which side its plan is on. Routing asks once per model of every
 * evaluation, so each project's bound tasks are grouped once and kept until
 * a task changes; the side itself is read live, since a sign-in can learn it.
 */
export function projectAccounts(
  tasks: ProjectTasks,
  pool: Pick<AccountPool, "list" | "planSideSync">,
): (taskId: string, piProviderId: string) => string | undefined {
  let byProject: Map<string, ProjectTask[]> | undefined;
  let byId: Map<string, ProjectTask> | undefined;
  tasks.onChange(() => {
    byProject = undefined;
    byId = undefined;
  });
  const grouped = () => {
    if (byProject && byId) return { byProject, byId };
    const projects = new Map<string, ProjectTask[]>();
    const ids = new Map<string, ProjectTask>();
    for (const task of tasks.list()) {
      ids.set(task.id, task);
      if (!task.accountId) continue;
      const rows = projects.get(task.projectId) ?? [];
      rows.push(task);
      projects.set(task.projectId, rows);
    }
    const at = (task: ProjectTask) => task.startedAt ?? task.createdAt;
    for (const rows of projects.values()) rows.sort((a, b) => at(b) - at(a));
    byProject = projects;
    byId = ids;
    return { byProject, byId };
  };
  return (taskId, piProviderId) => {
    const planSide = pool.planSideSync?.bind(pool);
    if (!planSide) return undefined;
    const { byProject, byId } = grouped();
    const task = byId.get(taskId) ?? tasks.get(taskId);
    if (!task) return undefined;
    const accounts = new Set(pool.list(piProviderId).map((account) => account.id));
    for (const other of byProject.get(task.projectId) ?? []) {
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

type AnyTask = Pick<
  TaskRecord,
  "id" | "projectId" | "accountId" | "deviceId" | "createdAt" | "startedAt"
>;

/**
 * The plan side a project's work keeps to wherever it runs
 * (docs/claude-client.md, "Work and personal plans"): the side of the
 * account its most recent other task ran on, here or on a computer that
 * runs work, among those whose side `sideOf` knows. A task on a computer
 * reads the account it last ran on there. Undefined when none is known, so
 * a computer ranks its accounts as it would with no side. Each project's
 * tasks are grouped once and kept until a task changes; the side is read live.
 */
export function projectSideAnywhere(
  tasks: {
    get(id: string): AnyTask | undefined;
    list(): AnyTask[];
    onChange(listener: () => void): () => void;
  },
  sideOf: (task: AnyTask) => PlanSide | undefined,
): (taskId: string) => PlanSide | undefined {
  let byProject: Map<string, AnyTask[]> | undefined;
  tasks.onChange(() => {
    byProject = undefined;
  });
  const grouped = () => {
    if (byProject) return byProject;
    const projects = new Map<string, AnyTask[]>();
    for (const task of tasks.list()) {
      if (!task.accountId && !task.deviceId) continue;
      const rows = projects.get(task.projectId) ?? [];
      rows.push(task);
      projects.set(task.projectId, rows);
    }
    const at = (task: AnyTask) => task.startedAt ?? task.createdAt;
    for (const rows of projects.values()) rows.sort((a, b) => at(b) - at(a));
    byProject = projects;
    return projects;
  };
  return (taskId) => {
    const task = tasks.get(taskId);
    if (!task) return undefined;
    for (const other of grouped().get(task.projectId) ?? []) {
      if (other.id === taskId) continue;
      const side = sideOf(other);
      if (side) return side;
    }
    return undefined;
  };
}
