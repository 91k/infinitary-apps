import { forgeOf } from "@shared/forge";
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

type NamedRepo = {
  origin?: string | null;
  workingBranch?: string | null;
  /** The registry's host, already resolved with the known hosts. */
  host?: { kind: string } | null;
};

/** Working branches of registered projects the route names, protected as the default branch is. */
export function routeWorkingBranches(
  repos: { list(): readonly NamedRepo[] },
  path: string,
): () => Promise<readonly string[]> {
  return async () => {
    const named = repoNamedIn(path);
    const names = repos.list().flatMap((repo) => {
      const branch = repo.workingBranch?.trim();
      if (!branch) return [];
      const parsed = forgeOf(repo.origin);
      if (named) {
        if (!parsed.name || parsed.name.toLowerCase() !== named.name.toLowerCase()) return [];
        const owner = parsed.owner?.toLowerCase() ?? "";
        const askedOwner = named.owner.toLowerCase();
        const same = owner === askedOwner || owner.endsWith(`/${askedOwner}`);
        return same ? [branch] : [];
      }
      // A GitLab route can name the project by number. That number is not the
      // origin path, and this guard does not read the project, so every
      // registered GitLab working branch is protected on that write. The kind
      // comes from the saved host: forgeOf without the known hosts reads
      // GitLab on a company's own server as plain Git.
      return gitlabProjectNumber(path) && repo.host?.kind === "gitlab" ? [branch] : [];
    });
    return [...new Set(names)];
  };
}

/** GitLab's `/projects/123/...`, not Bitbucket Data Center's `/projects/{key}/repos/{slug}`. */
function gitlabProjectNumber(path: string): boolean {
  const parts = path.split("?")[0]?.split("/").filter(Boolean).map(decodePart) ?? [];
  const at = parts.findIndex((part) => part.toLowerCase() === "projects");
  const id = at >= 0 ? parts[at + 1] : undefined;
  return Boolean(id && /^\d+$/.test(id) && parts[at + 2]?.toLowerCase() !== "repos");
}

function repoNamedIn(path: string): { owner: string; name: string } | undefined {
  const parts = path.split("?")[0]?.split("/").filter(Boolean).map(decodePart) ?? [];
  const lead = parts[0]?.toLowerCase();
  if ((lead === "repos" || lead === "repositories") && parts[1] && parts[2])
    return { owner: parts[1], name: parts[2] };
  if (lead === "projects" && parts[1]?.includes("/")) {
    const slash = parts[1].lastIndexOf("/");
    return { owner: parts[1].slice(0, slash), name: parts[1].slice(slash + 1) };
  }
  const projectsAt = parts.findIndex((part) => part.toLowerCase() === "projects");
  const reposAt = parts.findIndex((part) => part.toLowerCase() === "repos");
  if (projectsAt >= 0 && reposAt === projectsAt + 2 && parts[reposAt + 1])
    return { owner: parts[projectsAt + 1] ?? "", name: parts[reposAt + 1] ?? "" };
  return undefined;
}

function decodePart(part: string): string {
  try {
    return decodeURIComponent(part);
  } catch {
    return part;
  }
}
