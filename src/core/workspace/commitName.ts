import { forgeOf } from "@shared/forge";
import { isForgeHostName } from "@shared/forges";
import type { TaskShell } from "../session/session";
import { APP_GIT_EMAIL, APP_GIT_NAME, configValues, git } from "./git";

export type CommitName = { name: string; email: string };

/**
 * The name a crew commit carries when the computer's saved git settings give
 * none: the app's own identity, whose address has no account behind it.
 */
export const CREW_FALLBACK_COMMIT_NAME: CommitName = {
  name: APP_GIT_NAME,
  email: APP_GIT_EMAIL,
};

/** A hung git must not hold a session's open. */
const RESOLVE_TIMEOUT_MS = 10 * 1000;

/**
 * The variables git reads a commit's author from ahead of saved settings,
 * dropped for the read: an app started from a crewmate's shell inherits
 * that shell's pair.
 */
const INHERITED_AUTHOR = { GIT_AUTHOR_NAME: undefined, GIT_AUTHOR_EMAIL: undefined };

/**
 * The name git would commit under in `cwd` from saved settings alone: the
 * repository's, then the person's, then the system's. `useConfigOnly` stops
 * git guessing one from the account and computer names, so a computer with
 * none saved gets the Infinitary name instead of a made-up one.
 */
export async function resolveCommitName(cwd: string): Promise<CommitName> {
  const ident = await git(cwd, ["-c", "user.useConfigOnly=true", "var", "GIT_AUTHOR_IDENT"], {
    env: INHERITED_AUTHOR,
    timeoutMs: RESOLVE_TIMEOUT_MS,
  }).catch(() => "");
  // "Name <email> 1764000000 -0800"
  const [, name, email] = /^(.+?) <([^<>]+)> \d+ [+-]\d{4}$/.exec(ident) ?? [];
  return name && email ? { name, email } : CREW_FALLBACK_COMMIT_NAME;
}

export async function sessionCommitName(
  cwd: string,
  identity: (host: string) => CommitName | null,
): Promise<CommitName> {
  // A task keeps its remote when the project moves. Read the configured address,
  // not a transport rewrite, which can point even a hosted project at a local mirror.
  const origin = (await configValues(cwd, [], "remote.origin.url"))[0];
  const branch = await git(cwd, ["branch", "--show-current"]).catch((error: unknown) => {
    if (!origin && (error as { code?: number }).code === 128) return "";
    throw error;
  });
  const remote = branch && (await configValues(cwd, [], `branch.${branch}.remote`))[0];
  const url =
    remote && remote !== "origin"
      ? (await configValues(cwd, [], `remote.${remote}.url`))[0]
      : origin;
  if (remote && remote !== "." && !url) throw new Error("The task's saved remote has no address.");
  const host = forgeOf(url).host;
  return (host && isForgeHostName(host) ? identity(host) : null) ?? resolveCommitName(cwd);
}

/**
 * A crewmate session's shell with its commit name laid over it. Git reads
 * these variables ahead of `-c user.name` and every saved setting, so a
 * command that passes another name that way still commits under this one;
 * a command's own `--author`, or its own `GIT_AUTHOR_*` or
 * `GIT_COMMITTER_*` prefix, still outranks them.
 */
export function withCommitName(shell: TaskShell | undefined, commit: CommitName): TaskShell {
  return {
    env: {
      ...shell?.env,
      GIT_AUTHOR_NAME: commit.name,
      GIT_AUTHOR_EMAIL: commit.email,
      GIT_COMMITTER_NAME: commit.name,
      GIT_COMMITTER_EMAIL: commit.email,
    },
    path: shell?.path ?? [],
  };
}
