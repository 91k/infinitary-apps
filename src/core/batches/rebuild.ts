import type { BatchChange, BatchRecord } from "@shared/batches";
import type { RepoView } from "@shared/repos";
import type { Forge } from "../forge";
import type { BatchesOptions } from "./batches";
import { batchVersionIn, clashesWithBatch, LEFT_OUT_WORDS } from "./combine";
import {
  builtOnBatch,
  declarationsOf,
  practiceStands,
  rebuildStands,
  rebuildTold,
  toldPractice,
  toldRebuild,
} from "./line";
import { BATCH_WORDS } from "./words";

/**
 * A change rebuilt on an open batch (docs/forge.md, "A change rebuilt on an
 * open batch"): each change in line built on a batch version is marked so,
 * each other one is tried against the open batch's version, and a change that
 * clashes with it has its crewmate told once to rebuild on it. `Batches` owns
 * the record and its passes; these are the steps it hands over.
 */
export type RebuildOwner = {
  options: Pick<
    BatchesOptions,
    "builtOnVersion" | "clashes" | "merged" | "now" | "rebuild" | "settle" | "taskNote"
  >;
  record: (repoId: string) => BatchRecord;
  save: (repoId: string, record: BatchRecord) => BatchRecord;
  stillAt: (repo: RepoView) => boolean;
};

/** A change stacked on another pull request's branch, rather than built on another task's version. */
export function stacked(change: Pick<BatchChange, "after" | "base">): boolean {
  return change.base !== undefined && change.after === undefined;
}

export class BatchRebuilds {
  /**
   * The changes in line each project's passes already tried against its
   * open batch's version, by task, version and batch version, kept in
   * memory alone: after a restart each is tried once again.
   */
  private readonly tried = new Map<string, { at: string; keys: Set<string> }>();

  /** The keys tried for a project's open batch version `at`; a new version starts afresh. */
  private triedAt(repoId: string, at: string): Set<string> {
    const kept = this.tried.get(repoId);
    if (kept?.at === at) return kept.keys;
    const keys = new Set<string>();
    this.tried.set(repoId, { at, keys });
    return keys;
  }

  constructor(private readonly host: RebuildOwner) {}

  /**
   * Each ordinary change in line whose branch builds on an open batch
   * version, the one its crewmate was told to rebuild on or the open batch's
   * version now, read from git's history whatever repair was declared, is
   * marked as built on it (`onBatch`, docs/forge.md, "A change rebuilt on an
   * open batch"), so it goes behind that batch's changes and is carried as
   * its own difference from that version. Each version is read once per set
   * of batch versions; one that cannot be read now is read again next pass.
   */
  async markRebuilt(repo: RepoView, record: BatchRecord): Promise<BatchRecord> {
    // A held batch's version is its repair's to build on: a version built on it is a fix,
    // carried from the held version, never a change rebuilt on the batch.
    const open = record.open?.members.length && !record.open.hold ? record.open.head : undefined;
    const tried = this.triedAt(repo.id, record.open?.head ?? "");
    let next = record;
    for (const change of record.line) {
      // A part built on another's version is marked too: the combine counts a batch version
      // that carried that part as built on it (INF-6854). A stacked pull request is not.
      if (change.onBatch || change.fix || stacked(change)) continue;
      if (declarationsOf(record, change).length) continue;
      const told = record.rebuilds?.find((entry) => entry.taskId === change.taskId);
      const versions = [
        ...new Set(
          [told?.on, ...(told?.earlier ?? []).map((entry) => entry.on), open].filter(
            (version) => version !== undefined,
          ),
        ),
      ];
      if (versions.length === 0) continue;
      const key = `built:${change.taskId}:${change.head}:${versions.join(",")}`;
      if (tried.has(key)) continue;
      const on = await (this.host.options.builtOnVersion ?? batchVersionIn)({
        repoDir: repo.path,
        ...(repo.origin ? { remote: repo.origin } : {}),
        branch: change.branch,
        head: change.head,
        versions,
      }).catch(() => null);
      if (on === null) continue;
      tried.add(key);
      const onBatch = on ? builtOnBatch(next, change.taskId, on) : undefined;
      if (!onBatch) continue;
      next = {
        ...next,
        line: next.line.map((entry) =>
          entry.taskId === change.taskId && entry.head === change.head
            ? { ...entry, onBatch }
            : entry,
        ),
      };
    }
    return next === record || !this.host.stillAt(repo) ? record : this.host.save(repo.id, next);
  }

  /**
   * While a batch is open and checked, each change waiting in line is tried
   * once against its version with `merge-tree`, which writes no ref a
   * person sees (docs/forge.md, "A change rebuilt on an open batch"): one
   * that no longer combines with it has its crewmate told to rebuild it on
   * that version now, once per version of the change and set of changes in
   * the batch, rather than when the next batch leaves it out.
   */
  async tryLine(repo: RepoView): Promise<void> {
    const record = this.host.record(repo.id);
    const open = record.open;
    if (!open || open.hold || open.stale || open.members.length === 0 || !this.host.options.rebuild)
      return;
    const tried = this.triedAt(repo.id, open.head);
    for (const change of record.line) {
      // A version rebuilt on a batch whose changes no longer stand in the open batch at their
      // versions, nor merged at them, is told once to rebuild on the open batch as it is now.
      if (change.onBatch && !change.fix) {
        if (!this.batchStands(record, change.onBatch) && !rebuildTold(record, change))
          this.tellRebuild(repo.id, change, LEFT_OUT_WORDS.batchChanged(change.onBatch.head));
        continue;
      }
      // A fix, a stacked change and a part built on another's version that has not merged each
      // have their own place; the combine judges them. Once that part merged, the part's own
      // difference from it is tried, as the combine carries it (INF-6854).
      const merged = change.after ? this.mergedBase(record, change.after) : undefined;
      if (change.fix || stacked(change) || (change.after && !merged)) continue;
      const key = `${change.taskId}:${change.head}:${open.head}`;
      if (tried.has(key) || rebuildTold(record, change) || rebuildStands(record, change)) continue;
      const clashes = await (this.host.options.clashes ?? clashesWithBatch)({
        repoDir: repo.path,
        ...(repo.origin ? { remote: repo.origin } : {}),
        branch: change.branch,
        head: change.head,
        batch: open.head,
        ...(merged ? { merged } : {}),
      });
      // One that cannot be read at this version, as a moved branch, is tried again only once
      // the batch's version or the change's version moves.
      tried.add(key);
      if (!clashes || !this.host.stillAt(repo)) continue;
      this.tellRebuild(repo.id, change, LEFT_OUT_WORDS.clashesBatch);
    }
  }

  /** The version of `taskId` that merged, while no open batch carries it. */
  private mergedBase(record: BatchRecord, taskId: string): string | undefined {
    if (record.open?.members.some((member) => member.taskId === taskId)) return undefined;
    return this.host.options.merged?.(taskId);
  }

  /**
   * Each change still at the version a merged batch told it to rebuild
   * (`rebuildStands`), in line or left out, has its crewmate told once to
   * bring it up to date with the default branch, as a practice tells a clash
   * with it, approved or not (`merged` on the wake; INF-6854). The told
   * rebuild then no longer stands, so that version goes in line as any other
   * and the combine judges it; a version rebuilt on the merged batch is still
   * read as built on it (`BatchRebuild.earlier`). Its merge reads its place
   * again. Nothing is told while the default branch cannot be read.
   */
  async wakeStanding(repo: RepoView, forge: Forge): Promise<BatchRecord> {
    const record = this.host.record(repo.id);
    const standing = [...record.line, ...record.leftOut].filter((change) =>
      rebuildStands(record, change),
    );
    if (standing.length === 0 || !this.host.options.rebuild) return record;
    const defaultBranch = await forge.defaultBranch().catch(() => undefined);
    const main = defaultBranch
      ? await forge.branchHead?.(defaultBranch).catch(() => undefined)
      : undefined;
    if (!defaultBranch || !main || !this.host.stillAt(repo)) return this.host.record(repo.id);
    const woken: string[] = [];
    for (const change of standing) {
      const current = this.host.record(repo.id);
      const overdue = current.rebuilds?.find((told) => told.taskId === change.taskId);
      if (!overdue || !rebuildStands(current, change)) continue;
      const reason = LEFT_OUT_WORDS.rebuildOverdue(overdue.on);
      const told = toldPractice(
        current,
        change,
        { on: main, branch: defaultBranch, members: [] },
        this.host.options.now(),
      );
      const saved = this.host.save(repo.id, told.record);
      woken.push(change.taskId);
      this.host.options.taskNote(change.taskId, BATCH_WORDS.rebuildMain(reason, main));
      this.host.options.rebuild?.({
        change,
        reason,
        told: told.told,
        ...(saved.open ? { open: saved.open } : {}),
        carries: [],
        merged: true,
      });
    }
    if (woken.length) this.host.options.settle(woken);
    return this.host.record(repo.id);
  }

  /**
   * Whether every change a rebuilt version was built on still stands where
   * the combine carries it: in the open batch at that version, merged at it,
   * or, for a practice version, waiting in line at it ahead of the next batch.
   */
  private batchStands(record: BatchRecord, onBatch: NonNullable<BatchChange["onBatch"]>): boolean {
    return practiceStands(
      record,
      onBatch.members,
      record.line.map(({ taskId, head }) => ({ taskId, head })),
    );
  }

  /**
   * The left-out changes whose crewmate was told to rebuild on the batch on
   * `branch`, which just ended, merged or not: their merge reads their place
   * again, which no longer asks them to rebuild on it.
   */
  toldOn(record: BatchRecord, branch: string): string[] {
    return record.leftOut
      .filter((entry) => entry.rebuild?.branch === branch)
      .map((entry) => entry.taskId);
  }

  /** Settle the left-out changes told to rebuild on the batch on `branch`, which ended unmerged. */
  settleTold(record: BatchRecord, branch: string): void {
    const told = this.toldOn(record, branch);
    if (told.length) this.host.options.settle(told);
  }

  /**
   * Tell a change's crewmate to rebuild it on the open batch's version, once
   * per version of the change and set of changes in the batch, and keep
   * that on the record (`toldRebuild`).
   */
  tellRebuild(repoId: string, change: Pick<BatchChange, "taskId" | "head">, reason: string): void {
    const told = toldRebuild(this.host.record(repoId), change, this.host.options.now());
    if (!told.told) return;
    const saved = this.host.save(repoId, told.record);
    if (!told.fresh || !saved.open) return;
    this.host.options.taskNote(change.taskId, BATCH_WORDS.rebuild(reason, told.told.on));
    this.host.options.rebuild?.({
      change,
      reason,
      told: told.told,
      open: saved.open,
      carries: saved.open.members.map(({ taskId, title }) => ({ taskId, title })),
    });
  }
}
