import { existsSync, readdirSync, statSync } from "node:fs";
import { mkdir, utimes } from "node:fs/promises";
import { dirname, join } from "node:path";
import koffi from "koffi";
import { clonesFrom } from "../folderMove/copy";
import { hostPlatform } from "../platform";
import { git } from "./git";
import { commonDir, ownCheckout, repoKey, repoOf } from "./worktreePool";

/**
 * Cloned working copies (infinitary-apps issue #276). `git worktree add`
 * writes every tracked file of a new working copy again, so each copy of a
 * large project costs the whole checkout in disk. Where the disk clones
 * (APFS), a new copy is instead cloned from one clean checkout of its
 * project kept here, its seed: the copy's files share the seed's blocks
 * until either side changes one, so only edited files take new space.
 *
 * Safety rules:
 * - the seed is a detached checkout of the same repository, moved to each
 *   new copy's commit before it is cloned, and is never worked in;
 * - a cloned copy is handed out only when git reads it clean at its commit,
 *   so it holds what a plain checkout would; anything else is removed and
 *   the caller writes the copy as before;
 * - a seed git cannot prove clean, or of its own repository, is retired and
 *   made again;
 * - a seed unused for a week, or whose repository is gone, is retired at
 *   boot.
 *
 * The filesystem is the state: one seed per repository at
 * `<seeds>/<repo key>`. The core is one process, so an in-process queue per
 * repository keeps a seed still while it moves or is cloned.
 */

export type WorktreeSeedsOptions = {
  /** The system the copies are made on; only a Mac's disk is asked whether it clones. */
  platform?: NodeJS.Platform;
  /** A seed unused this long is retired at boot. */
  maxIdleAgeMs?: number;
};

const MAX_IDLE_AGE_MS = 7 * 24 * 60 * 60 * 1000;

/** clonefile(2)'s flag: a symbolic link is cloned as the link, never followed. */
const CLONE_NOFOLLOW = 0x0001;

let clonefile: ((from: string, to: string, flags: number) => number) | undefined;

/**
 * Clones every top-level entry of `from` but its `.git` link into `to`. One
 * clonefile(2) of a folder clones everything under it with the folder, so a
 * checkout of tens of thousands of files clones in well under a second,
 * where `cp -c -R` clones file by file. Node cannot clone on a Mac.
 */
function cloneEntries(from: string, to: string): void {
  clonefile ??= koffi
    .load("/usr/lib/libSystem.B.dylib")
    // i18n-exempt: a C declaration koffi binds, never shown to a person
    .func("int clonefile(const char *src, const char *dst, uint32_t flags)");
  for (const entry of readdirSync(from)) {
    if (entry === ".git") continue;
    if (clonefile(join(from, entry), join(to, entry), CLONE_NOFOLLOW) !== 0)
      throw new Error(`clonefile of ${entry} failed (errno ${koffi.errno()})`);
  }
}

export class WorktreeSeeds {
  private readonly queues = new Map<string, Promise<unknown>>();

  constructor(
    private readonly seedsDir: string,
    /** Removes a directory the seeds give up on (rename into the trash, delete in the background). */
    private readonly discard: (dir: string) => Promise<void>,
    private readonly options: WorktreeSeedsOptions = {},
  ) {}

  /**
   * Adds a working copy of `repoDir`'s repository at `target`, detached at
   * `commit`, by cloning its seed, and answers true; or answers false with
   * nothing left at `target` when cloning cannot make it, so the caller adds
   * the copy as git writes it. Never throws.
   */
  async addDetached(repoDir: string, target: string, commit: string): Promise<boolean> {
    const platform = this.options.platform ?? hostPlatform();
    if (platform !== "darwin") return false;
    const common = await commonDir(repoDir).catch(() => null);
    if (!common) return false;
    const key = repoKey(common);
    return this.serial(key, async () => {
      try {
        await mkdir(this.seedsDir, { recursive: true });
        await mkdir(dirname(target), { recursive: true });
        if (!clonesFrom(this.seedsDir, dirname(target), platform)) return false;
        const seed = join(this.seedsDir, key);
        await this.moveSeed(seed, common, commit);
        await git(repoDir, ["worktree", "add", "--no-checkout", "--detach", target, commit]);
        try {
          cloneEntries(seed, target);
          // --no-checkout leaves no index: read it from the commit, then let
          // git compare every cloned file with it.
          await git(target, ["reset", "--quiet"]);
          await git(target, ["update-index", "-q", "--refresh"]);
          if (!(await isCleanCheckout(target)))
            throw new Error(`the copy cloned from ${seed} does not match ${commit}`);
        } catch (caught) {
          await this.discard(target);
          await git(repoDir, ["worktree", "prune"]).catch(() => {});
          throw caught;
        }
        const now = new Date();
        await utimes(seed, now, now);
        return true;
      } catch (caught) {
        console.warn(`[worktree-seeds] could not clone a copy at ${target}:`, caught);
        return false;
      }
    });
  }

  /**
   * Boot: retires each seed whose repository is gone, that is not a
   * checkout of its own, or that no copy was cloned from within the age
   * limit. Never throws.
   */
  async sweep(): Promise<void> {
    let keys: string[];
    try {
      keys = readdirSync(this.seedsDir);
    } catch {
      return;
    }
    const now = Date.now();
    for (const key of keys) {
      const seed = join(this.seedsDir, key);
      await this.serial(key, async () => {
        const common = await ownCheckout(seed).catch(() => null);
        let used = 0;
        try {
          used = statSync(seed).mtimeMs;
        } catch {}
        if (common && repoKey(common) === key && now - used <= this.maxIdleAgeMs) return;
        await this.retire(seed);
      });
    }
  }

  /**
   * Makes `seed` a clean detached checkout of `commit`: an existing one
   * moves there, git writing only the files that differ; one that is
   * missing, of another repository or not clean is made again.
   */
  private async moveSeed(seed: string, common: string, commit: string): Promise<void> {
    if (existsSync(seed)) {
      const own = await ownCheckout(seed).catch(() => null);
      const moved =
        own === common &&
        (await git(seed, ["checkout", "--quiet", "--detach", commit]).then(
          () => true,
          () => false,
        ));
      if (moved && (await isCleanCheckout(seed))) return;
      await this.retire(seed);
    }
    await git(repoOf(common), ["worktree", "add", "--detach", seed, commit]);
  }

  /** A seed leaves for good: out of its path (the caller's discard), then git forgets it. Never throws. */
  private async retire(seed: string): Promise<void> {
    const common = await commonDir(seed).catch(() => null);
    await this.discard(seed).catch((caught) => {
      console.warn(`[worktree-seeds] could not retire ${seed}:`, caught);
    });
    if (common) await git(repoOf(common), ["worktree", "prune"]).catch(() => {});
  }

  private get maxIdleAgeMs(): number {
    return this.options.maxIdleAgeMs ?? MAX_IDLE_AGE_MS;
  }

  private serial<T>(key: string, step: () => Promise<T>): Promise<T> {
    const run = (this.queues.get(key) ?? Promise.resolve()).then(step, step);
    this.queues.set(
      key,
      run.catch(() => {}),
    );
    return run;
  }
}

/**
 * Detached with nothing changed, untracked or ignored: untracked and ignored
 * files are asked for explicitly, so a repository that hides them in its
 * config cannot make a stray file read as clean.
 */
async function isCleanCheckout(dir: string): Promise<boolean> {
  const status = await git(dir, [
    "status",
    "--porcelain=v2",
    "--branch",
    "--ignored",
    "--untracked-files=all",
  ]).catch(() => null);
  if (status === null) return false;
  const lines = status.split("\n").filter(Boolean);
  // i18n-exempt: git's own porcelain header for a detached HEAD
  const detached = lines.includes("# branch.head (detached)");
  return detached && lines.every((line) => line.startsWith("# "));
}
