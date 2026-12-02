import { randomBytes } from "node:crypto";
import type { BatchChange, BatchRecord } from "@shared/batches";
import type { RepoView } from "@shared/repos";
import { resolvedWorkBranch } from "@shared/workingBranch";
import type { BatchesOptions } from "./batches";
import {
  combine as combineChanges,
  deleteRef,
  fetchDefault,
  LEFT_OUT_WORDS,
  mergedBaseIn,
  PRACTICE_REF_PREFIX,
  pushRef,
  readable,
  versionsClash,
} from "./combine";
import { carried, practiceTold, rebuildStands, rebuildTold, toldPractice } from "./line";
import { BATCH_WORDS } from "./words";

/** Where a practice combine keeps the default branch it read and the version it wrote. */
const PRACTICE_BASE_REF = "refs/infinitary/practice/base";
const PRACTICE_HEAD_REF = "refs/infinitary/practice/head";

export type PracticeOwner = {
  options: Pick<
    BatchesOptions,
    | "combine"
    | "forgeFor"
    | "live"
    | "merged"
    | "mergedBase"
    | "now"
    | "rebuild"
    | "taskNote"
    | "unmergedBase"
  >;
  record: (repoId: string) => BatchRecord;
  save: (repoId: string, record: BatchRecord) => BatchRecord;
  stillAt: (repo: RepoView) => boolean;
  /** Tell a change's crewmate to rebuild on the open batch's version (`BatchRebuilds.tellRebuild`). */
  tellOpen: (repoId: string, change: BatchChange, reason: string) => void;
};

/**
 * A change rebuilt while it waits (docs/forge.md, "A change rebuilt while it
 * waits"): while approved changes wait in line, each pass practices the next
 * batch's combine at home - the same combine, onto the open batch's version
 * or the default branch, with the whole line in the order the next batch
 * takes it - and the combine itself pushes or checks nothing. Each change
 * it leaves out for a clash has its crewmate told once to rebuild it now: on
 * the default branch for a clash with it while no batch is open, on the open
 * batch's version for a clash with
 * that batch, and otherwise on the practice version just ahead of it, which
 * the app publishes only then, under a ref that is no branch
 * (`PRACTICE_REF_PREFIX`), and deletes once no told rebuild names it.
 */
export class BatchPractice {
  /**
   * The base and line each project's last practice combined, kept in memory
   * alone: an unchanged line, default branch and open batch combine nothing
   * again, and after a restart the first pass practices once more.
   */
  private readonly practiced = new Map<string, string>();

  constructor(private readonly host: PracticeOwner) {}

  async run(repo: RepoView): Promise<void> {
    await this.deleteUnnamed(repo);
    const record = this.host.record(repo.id);
    const open = record.open?.members.length ? record.open : undefined;
    // A held or unread batch is its repair's: a version built on it is a fix.
    if (!this.host.options.rebuild || open?.hold || open?.stale) return;
    const closed = (taskId: string) => !this.host.options.live(taskId);
    // The line as the next batch takes it once the open batch is done; a declared fix is the
    // held batch's own, and a clashing version whose rebuild stands goes in no batch.
    const line = carried({ ...record, open: undefined }, "none", closed).filter(
      (change) => !change.fix,
    );
    if (line.length === 0) return;
    const forge = this.host.options.forgeFor(repo);
    const defaultBranch = await resolvedWorkBranch(repo.workingBranch, () => forge.defaultBranch());
    const remote = repo.origin ? { remote: repo.origin } : {};
    const main = await fetchDefault({
      repoDir: repo.path,
      defaultBranch,
      ref: PRACTICE_BASE_REF,
      ...remote,
    });
    const onto = open?.head ?? main;
    // The open batch's version may be missing from this clone, as tryLine finds: nothing to practice on.
    if (!(await readable(repo.path, onto))) return;
    const key = [main, onto, ...line.map((c) => `${c.taskId}:${c.head}:${c.onBatch?.head}`)].join();
    if (this.practiced.get(repo.id) === key) return;
    const inOpen = (taskId: string) =>
      open?.members.find((member) => member.taskId === taskId)?.head;
    const { merged } = this.host.options;
    const mergedWith = (taskId: string) =>
      inOpen(taskId) ??
      record.receipts.find((entry) => entry.taskId === taskId)?.head ??
      merged?.(taskId);
    const result = await (this.host.options.combine ?? combineChanges)({
      repoDir: repo.path,
      defaultBranch,
      ...remote,
      changes: line,
      at: this.host.options.now(),
      onto,
      ...(record.ways ? { mergeCommits: record.ways.merge } : {}),
      keep: PRACTICE_HEAD_REF,
      merged: mergedWith,
      ...(this.host.options.unmergedBase ? { unmergedBase: this.host.options.unmergedBase } : {}),
      ...(this.host.options.mergedBase ? { mergedBase: this.host.options.mergedBase } : {}),
      mergedWith,
    });
    const baseMerged = (taskId: string) => !inOpen(taskId) && merged?.(taskId) !== undefined;
    const openMembers = (open?.members ?? []).map(({ taskId, head, title }) => ({
      taskId,
      head,
      title,
    }));
    // The changes still to be rebuilt ahead of each one, in line order.
    const clashing: BatchChange[] = [];
    for (const [index, change] of line.entries()) {
      const left = result.leftOut.find((entry) => entry.change.taskId === change.taskId);
      if (!left?.clash) continue;
      // A stacked change and a part built on another's version keep their own place, until
      // that part merged: then it is a change of its own (INF-6854).
      if (change.after ? !baseMerged(change.after) : change.base) continue;
      const earlier = [...clashing];
      clashing.push(change);
      const current = this.host.record(repo.id);
      if (rebuildTold(current, change) || rebuildStands(current, change)) continue;
      // Tried as the combine carries it: a part whose base merged, as its own difference from it.
      const from = change.after
        ? await mergedBaseIn(repo.path, change.head, merged?.(change.after))
        : undefined;
      // A change that no longer combines with the default branch alone, with no batch to build
      // on, is brought up to date with it: no version carrying the changes ahead is needed.
      const mainClash =
        !open && !change.onBatch && (await versionsClash(repo.path, main, change.head, from));
      const ahead = mainClash
        ? []
        : result.members.filter((member) =>
            line.slice(0, index).some((entry) => entry.taskId === member.taskId),
          );
      const carries = [
        ...openMembers,
        ...ahead.map(({ taskId, head, title }) => ({ taskId, head, title })),
      ];
      const members = carries.map(({ taskId, head }) => ({ taskId, head }));
      if (practiceTold(current, change, members)) continue;
      // A change that also clashes with an earlier one still to be rebuilt waits for that
      // rebuild, so its crewmate rebuilds once, on a version that carries both.
      let waits = false;
      for (const before of mainClash ? [] : earlier)
        if (await versionsClash(repo.path, before.head, change.head, from)) {
          waits = true;
          break;
        }
      if (waits || !this.host.stillAt(repo)) continue;
      const on = ahead.at(-1)?.commit ?? onto;
      if (open && on === open.head) {
        this.host.tellOpen(repo.id, change, LEFT_OUT_WORDS.clashesBatch);
        continue;
      }
      let reason = mainClash ? LEFT_OUT_WORDS.conflict : left.reason;
      if (!mainClash && left.ahead)
        reason = LEFT_OUT_WORDS.aheadInLine(
          ahead.find((m) => m.taskId === left.ahead)?.title ?? "",
        );
      // A rebuilt version's batch reason names no change ahead: name the first one it clashes
      // with, skipping each it carries at that change's version, whose copy is already in it, so
      // git would read the two as clashing over lines the crewmate already resolved. With none,
      // the batch reason stands.
      else if (!mainClash)
        for (const member of ahead) {
          const inVersion = change.onBatch?.members.some(
            (built) => built.taskId === member.taskId && built.head === member.head,
          );
          if (!inVersion && (await versionsClash(repo.path, member.head, change.head, from))) {
            reason = LEFT_OUT_WORDS.aheadInLine(member.title);
            break;
          }
        }
      let branch = defaultBranch;
      if (members.length) {
        branch = `${PRACTICE_REF_PREFIX}${randomBytes(4).toString("hex")}`;
        // Kept to delete before the push, so a push that never comes back is still deleted.
        this.host.save(repo.id, {
          ...current,
          practiced: [...(current.practiced ?? []), branch],
        });
        // A host that refuses such a ref tells nothing: the change is left out as the batch forms.
        const pushed = await pushRef({ repoDir: repo.path, ref: branch, head: on, ...remote }).then(
          () => true,
          () => false,
        );
        if (!pushed) continue;
      }
      const told = toldPractice(
        this.host.record(repo.id),
        change,
        { on, branch, members },
        this.host.options.now(),
      );
      this.host.save(repo.id, told.record);
      this.host.options.taskNote(
        change.taskId,
        members.length
          ? BATCH_WORDS.rebuildWaiting(reason, on)
          : BATCH_WORDS.rebuildMain(reason, on),
      );
      this.host.options.rebuild?.({
        change,
        reason,
        told: told.told,
        ...(open ? { open } : {}),
        carries: carries.map(({ taskId, title }) => ({ taskId, title })),
      });
    }
    this.practiced.set(repo.id, key);
  }

  /** Delete each published practice version no told rebuild names any more. */
  private async deleteUnnamed(repo: RepoView): Promise<void> {
    const record = this.host.record(repo.id);
    const named = new Set((record.rebuilds ?? []).map((told) => told.branch));
    const unnamed = (record.practiced ?? []).filter((ref) => !named.has(ref));
    if (unnamed.length === 0) return;
    const remote = repo.origin ? { remote: repo.origin } : {};
    const deleted: string[] = [];
    for (const ref of unnamed)
      await deleteRef({ repoDir: repo.path, ref, ...remote }).then(
        () => deleted.push(ref),
        // The host cannot be reached now: the next pass tries again.
        () => {},
      );
    if (deleted.length === 0) return;
    const now = this.host.record(repo.id);
    const practiced = (now.practiced ?? []).filter((branch) => !deleted.includes(branch));
    const { practiced: _practiced, ...rest } = now;
    this.host.save(repo.id, practiced.length ? { ...rest, practiced } : rest);
  }
}
