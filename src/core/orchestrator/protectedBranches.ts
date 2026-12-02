import type { ApiRoute } from "../forge";
import type { ApiDialect } from "../forge/api";
import { guardApiWrite } from "../forge/apiWriteGuard";

type BranchReader = {
  tasks: { get(id: string): { repoId?: string | null } | undefined };
  repos: { get(id: string): { workingBranch?: string | null } | undefined };
};

/** The task's working branch, protected as the default branch is. */
export function protectedBranches(
  options: BranchReader,
  taskId: string,
): () => Promise<readonly string[]> {
  return async () => {
    const repoId = options.tasks.get(taskId)?.repoId;
    const name = repoId ? options.repos.get(repoId)?.workingBranch : undefined;
    return name ? [name] : [];
  };
}

/** A task write's guard, including the working branch when one is set. */
export function taskWriteGuard(
  options: BranchReader,
  taskId: string,
): (
  kind: ApiDialect,
  route: ApiRoute,
  body: unknown,
  defaultBranch: () => Promise<string>,
) => Promise<void> {
  const extra = protectedBranches(options, taskId);
  return (kind, route, body, defaultBranch) =>
    guardApiWrite(kind, route, body, defaultBranch, extra);
}
