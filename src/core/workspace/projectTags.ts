import { git, REMOTE_TIMEOUT_MS } from "./git";

/** A project's tag, by name, with the commit it tags (an annotated tag peeled to its commit). */
export type ProjectTag = { name: string; commit: string };

const NO_PROMPT = { GIT_TERMINAL_PROMPT: "0" };
const NO_LAZY_FETCH = { GIT_NO_LAZY_FETCH: "1" };

/**
 * The tags a project's origin holds now, read with `git ls-remote` without
 * changing the folder (docs/task-record.md, "A tag wait"); a folder with no
 * origin reads its own tags. The folder's own fetches skip tags
 * (`--no-tags`), so its local tags say nothing of origin's. Throws when
 * origin cannot be read.
 */
export async function projectTags(
  repoDir: string,
  timeoutMs = REMOTE_TIMEOUT_MS,
): Promise<ProjectTag[]> {
  const remotes = await git(repoDir, ["remote"]);
  const listed = remotes.split("\n").some((remote) => remote.trim() === "origin")
    ? await git(repoDir, ["ls-remote", "--tags", "--", "origin"], { timeoutMs, env: NO_PROMPT })
    : await git(repoDir, [
        "for-each-ref",
        "refs/tags",
        // i18n-exempt: git's format string
        "--format=%(objectname) %(refname)%0a%(*objectname) %(refname)^{}",
      ]);
  // An annotated tag lists its tag object, then `^{}` with the commit it tags.
  const tags = new Map<string, string>();
  for (const line of listed.split("\n")) {
    const [commit, ref] = line.trim().split(/\s+/);
    if (!commit || !ref?.startsWith("refs/tags/")) continue;
    const peeled = ref.endsWith("^{}");
    const name = ref.slice("refs/tags/".length, peeled ? -3 : undefined);
    if (peeled || !tags.has(name)) tags.set(name, commit);
  }
  return [...tags].map(([name, commit]) => ({ name, commit }));
}

/**
 * Each commit of `commits` the folder holds, with its committer time in
 * seconds; a commit the folder lacks is left out. Read with no lazy fetch,
 * so a partial clone's missing object stays missing rather than being asked
 * of its remote.
 */
export async function heldCommitTimes(
  repoDir: string,
  commits: readonly string[],
): Promise<Map<string, number>> {
  const times = new Map<string, number>();
  if (commits.length === 0) return times;
  const listed = await git(
    repoDir,
    // i18n-exempt: git's format string
    ["log", "--no-walk=unsorted", "--ignore-missing", "--format=%H %ct", ...new Set(commits)],
    { env: NO_LAZY_FETCH },
  );
  for (const line of listed.split("\n")) {
    const [commit, time] = line.trim().split(" ");
    if (commit && time) times.set(commit, Number(time));
  }
  return times;
}

/** Whether `ancestor` is in the history of `descendant`. */
export async function holds(
  repoDir: string,
  ancestor: string,
  descendant: string,
): Promise<boolean> {
  return git(repoDir, ["merge-base", "--is-ancestor", ancestor, descendant], {
    env: NO_LAZY_FETCH,
  }).then(
    () => true,
    () => false,
  );
}

/**
 * Fetches the commits of origin's tags `names` into the folder's objects,
 * creating no tag or branch; the caller runs it as one of the folder's
 * fetches (`WorkspaceService.oneFetchAtATime`).
 */
export async function fetchTagCommits(
  repoDir: string,
  names: readonly string[],
  timeoutMs = REMOTE_TIMEOUT_MS,
): Promise<void> {
  const refs = names.map((name) => `refs/tags/${name}`);
  await git(
    repoDir,
    ["fetch", "--quiet", "--no-tags", "--no-write-fetch-head", "origin", ...refs],
    {
      timeoutMs,
      env: NO_PROMPT,
    },
  );
}
