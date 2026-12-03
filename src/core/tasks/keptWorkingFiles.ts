import { randomUUID } from "node:crypto";
import {
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { fileSizeWords } from "@shared/attachments";
import { formatDate } from "@shared/i18n/format";
import * as m from "@shared/i18n/messages.generated";
import { type SaidPart, said, saidLine, saidPart } from "@shared/i18n/said";
import {
  KEPT_FILES_LENGTHS,
  KEPT_FILES_MS,
  type KeptFilesLength,
  type KeptFilesView,
  keepsLonger,
} from "@shared/keptFiles";
import { z } from "zod";
import type { AppPaths } from "../paths";
import { lstat, mkdir, rename, rm } from "../plainFs";
import { HANDOVER_IN_DIR_NAME } from "./handoverFiles";
import { NEVER_KEPT_PARTS, sizeOf, trashParts } from "./taskLeftovers";
import type { TaskService } from "./taskService";
import { OLDER_TEMP_MARKER_NAME, TEMP_DIR_NAME, TEMP_MARKER_NAME } from "./taskTemp";

/**
 * Kept working files (INF-8658's approved plan; docs/task-retention.md,
 * "Keeping working files longer"): while the person keeps a closed task's
 * working files longer than a week, the passes that would delete them -
 * the temporary folder at the close, evidence and the crewmate's other
 * leftovers a week on - move them here instead, one rename per part, into
 * `kept-files/<task key>/` beside a note saying they are not the task's
 * record. They go once the chosen time after the close ends, as leftovers
 * go today; `forever` never ends.
 *
 * Never moved here: the app's own parts of the task folder (the passes never
 * hand them over), what the app derives (`NEVER_KEPT_PARTS`), and anything
 * Google's clock owns - the hand-over files the outside-data ledger names
 * and the long tool answers in `temp/answers/` - which go at the moment the
 * files would have gone today, so no pass has to reach this folder.
 *
 * One writer: this class. It keeps an index, `index.json`, with each kept
 * task's close and bytes, so the row's size and the expiry pass read one
 * file, never walk the folder; each task's `.kept.json` holds the same
 * entry, so an unreadable index is rebuilt from them.
 */

const INDEX_FILE = "index.json";
const ENTRY_FILE = ".kept.json";
// i18n-exempt: a file name, the same in every language so a language change never leaves a second note
const NOTE_FILE = "ABOUT THESE FILES.txt";
/** The long tool answers inside a temporary folder (`serveAnswerFiles`), which may hold words from outside. */
const ANSWERS_DIR_NAME = "answers";

const entrySchema = z.object({
  taskId: z.string().min(1),
  key: z.string().min(1),
  closedAt: z.number(),
  bytes: z.number().nonnegative(),
});
type KeptEntry = z.infer<typeof entrySchema>;
const indexSchema = z.object({ entries: z.array(entrySchema) });

type TasksReader = Pick<TaskService, "get" | "note">;

export type KeptWorkingFilesOptions = {
  paths: Pick<AppPaths, "keptFilesDir" | "worktreeTrashDir" | "crewmatesDir">;
  tasks: TasksReader;
  /** The person's chosen length, read at each decision so a change applies at once. */
  length: () => KeptFilesLength;
  /** The files from outside the ledger names in a task's hand-over folder, and their removal from it. */
  outside: {
    filesOf: (taskId: string) => readonly { file: string }[];
    removed: (taskId: string, files: readonly string[]) => void;
  };
  deleteInBackground: (dir: string) => void;
  now: () => number;
};

/** A task key as a folder name: its own characters where they are safe in a path. */
function folderName(key: string): string {
  const safe = key.replace(/[^A-Za-z0-9._-]/g, "-").replace(/^\.+/, "");
  return safe || "task";
}

/** The day kept files go, as the timeline says it ("2027-03-03"), the same in every language. */
function dayOf(until: number): string {
  // This computer's calendar day, as the note in the folder and the person read it; toISOString would give UTC's.
  const at = new Date(until);
  const two = (n: number) => String(n).padStart(2, "0");
  return `${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())}`;
}

/** "the evidence folder and 2 other things its crewmate left, 1.4 GB", as a fact. */
export function leftoversSaid(names: readonly string[], bytes: number): SaidPart {
  const size = fileSizeWords(bytes);
  const count = names.filter((name) => name !== "evidence").length;
  if (!names.includes("evidence")) return saidPart("taskLeftoversOthers", { count, size });
  return count > 0
    ? saidPart("taskLeftoversEvidenceAnd", { count, size })
    : saidPart("taskLeftoversEvidence", { size });
}

/** The timeline's note for leftovers moved apart, kept until `until` (Infinity: until removed). */
export function keptLeftoversNote(until: number, names: readonly string[], bytes: number) {
  const what = leftoversSaid(names, bytes);
  return saidLine(
    Number.isFinite(until)
      ? said("taskKeptLeftovers", { until: dayOf(until), what })
      : said("taskKeptLeftoversForever", { what }),
  );
}

/** The timeline's note for a temporary folder moved apart at the close. */
export function keptTempNote(until: number, bytes: number) {
  const size = fileSizeWords(bytes);
  return saidLine(
    Number.isFinite(until)
      ? said("taskKeptTemp", { until: dayOf(until), size })
      : said("taskKeptTempForever", { size }),
  );
}

export class KeptWorkingFiles {
  private entries = new Map<string, KeptEntry>();
  private running: Promise<void> | undefined;
  private again = false;

  constructor(private readonly options: KeptWorkingFilesOptions) {
    this.entries = this.read();
  }

  /**
   * When a closed task's files, due to go now, are kept until instead:
   * its close plus the chosen length, or null when that is not later than
   * now, or the person keeps them no longer than a week, so they go as today.
   */
  keptUntil(closedAt: number): number | null {
    const length = this.options.length();
    if (!keepsLonger(length)) return null;
    const until = closedAt + KEPT_FILES_MS[length];
    return until > this.options.now() ? until : null;
  }

  /**
   * Whether the home holds back a cleanup order to the computer that runs
   * a task closed at `closedAt`: before its close plus the chosen length,
   * so its files wait in place there until that time ends.
   */
  holdsElsewhere(closedAt: number): boolean {
    const length = this.options.length();
    return keepsLonger(length) && closedAt + KEPT_FILES_MS[length] > this.options.now();
  }

  /**
   * Moves these leftovers of a task's folder apart: what the app derives
   * goes to the trash as today, a temporary folder first loses what
   * Google's clock owns, and everything else is renamed into the task's
   * kept folder. A part that cannot be renamed stays in place and the call
   * throws, so the pass tries again; nothing kept is ever deleted here.
   */
  async keepApart(
    taskId: string,
    closedAt: number,
    folder: string,
    names: readonly string[],
  ): Promise<{ keptFiles: string[]; removedFiles: string[]; bytes: number; removedBytes: number }> {
    const never = names.filter(
      (name) =>
        NEVER_KEPT_PARTS.has(name) || name === TEMP_MARKER_NAME || name === OLDER_TEMP_MARKER_NAME,
    );
    const keep = names.filter((name) => !never.includes(name));
    const removedBytes = await trashParts(
      folder,
      never,
      this.options.paths.worktreeTrashDir,
      taskId,
      this.options.deleteInBackground,
    );
    const removedFiles = [...never];
    if (keep.includes(TEMP_DIR_NAME)) {
      removedFiles.push(...(await this.withoutOutsideWords(taskId, join(folder, TEMP_DIR_NAME))));
    }
    let bytes = 0;
    if (keep.length > 0) {
      const into = await this.folderFor(taskId, closedAt);
      for (const name of keep) {
        const size = await sizeOf(join(folder, name));
        await rename(join(folder, name), await freeName(into, name));
        this.add(taskId, closedAt, size);
        bytes += size;
      }
    }
    return { keptFiles: keep, removedFiles, bytes, removedBytes };
  }

  /**
   * A provisioned temporary folder at its task's close: what Google's clock
   * owns goes, then the folder is renamed into the task's kept folder as
   * `temp`. Answers whether it moved.
   */
  async keepTemp(taskId: string, closedAt: number, temp: string): Promise<boolean> {
    await this.withoutOutsideWords(taskId, temp);
    const bytes = await sizeOf(temp);
    const into = await this.folderFor(taskId, closedAt);
    const moved = await rename(temp, await freeName(into, TEMP_DIR_NAME)).then(
      () => true,
      () => false,
    );
    if (moved) this.add(taskId, closedAt, bytes);
    return moved;
  }

  /**
   * One pass: every kept task whose chosen time after its close has ended
   * goes to the trash and is deleted in the background, with a quiet note on
   * its timeline. Never throws; a folder that cannot move is tried again.
   */
  sweep(): Promise<void> {
    if (this.running) {
      this.again = true;
      return this.running;
    }
    this.running = (async () => {
      try {
        do {
          await Promise.resolve();
          this.again = false;
          await this.expire().catch((caught) => {
            console.warn("[tasks] the pass over kept working files failed:", caught);
          });
        } while (this.again);
      } finally {
        this.running = undefined;
      }
    })();
    return this.running;
  }

  async settled(): Promise<void> {
    await this.running;
  }

  view(): KeptFilesView {
    const now = this.options.now();
    const entries = [...this.entries.values()];
    const goes = Object.fromEntries(
      KEPT_FILES_LENGTHS.map((length) => [
        length,
        entries.filter((entry) => entry.closedAt + KEPT_FILES_MS[length] <= now).length,
      ]),
    ) as KeptFilesView["goes"];
    return {
      length: this.options.length(),
      bytes: Math.round(entries.reduce((sum, entry) => sum + entry.bytes, 0)),
      tasks: entries.length,
      goes,
    };
  }

  /** The Kept working files folder, made owner-only when it is not there yet. */
  folder(): string {
    mkdirSync(this.options.paths.keptFilesDir, { recursive: true, mode: 0o700 });
    return this.options.paths.keptFilesDir;
  }

  /**
   * Deletes every kept file for good, on the person's Remove or a purge:
   * the whole folder moves to the trash in one rename and is deleted below
   * the UI.
   */
  async removeAll(): Promise<void> {
    await this.running;
    const dir = this.options.paths.keptFilesDir;
    const stat = await lstat(dir).catch(() => undefined);
    this.entries = new Map();
    if (!stat) return;
    await mkdir(this.options.paths.worktreeTrashDir, { recursive: true });
    const aside = join(
      this.options.paths.worktreeTrashDir,
      `kept-files-${randomUUID().slice(0, 8)}`,
    );
    const moved = await rename(dir, aside).then(
      () => true,
      () => false,
    );
    if (moved) this.options.deleteInBackground(aside);
    else await rm(dir, { recursive: true, force: true });
  }

  private async expire(): Promise<void> {
    const length = this.options.length();
    const now = this.options.now();
    const ended = [...this.entries.values()].filter(
      (entry) => entry.closedAt + KEPT_FILES_MS[length] <= now,
    );
    if (ended.length === 0) return;
    try {
      for (const entry of ended) await this.expireOne(entry);
    } finally {
      // One write for the whole pass, so a shorter choice over many tasks never rewrites the index per task.
      this.write();
    }
  }

  private async expireOne(entry: KeptEntry): Promise<void> {
    const dir = join(this.options.paths.keptFilesDir, folderName(entry.key));
    const bytes = await trashParts(
      this.options.paths.keptFilesDir,
      (await lstat(dir).catch(() => undefined)) ? [folderName(entry.key)] : [],
      this.options.paths.worktreeTrashDir,
      entry.taskId,
      this.options.deleteInBackground,
    );
    this.entries.delete(entry.key);
    if (this.options.tasks.get(entry.taskId)) {
      const gone = bytes || entry.bytes;
      const line = saidLine(said("taskKeptRemoved", { size: fileSizeWords(gone) }));
      this.options.tasks.note(entry.taskId, line.text, {
        news: false,
        data: { said: line.said, keptRemoved: entry.closedAt, bytes: gone },
      });
    }
  }

  /**
   * Deletes, inside a temporary folder about to be kept, what Google's
   * clock owns: each hand-over file the outside-data ledger names, which
   * leaves the ledger, and the long tool answers. Answers what went.
   */
  private async withoutOutsideWords(taskId: string, temp: string): Promise<string[]> {
    const gone: string[] = [];
    const named = this.options.outside.filesOf(taskId).map((entry) => entry.file);
    if (named.length > 0) {
      const handover = join(temp, HANDOVER_IN_DIR_NAME);
      for (const file of named) await rm(join(handover, file), { force: true });
      this.options.outside.removed(taskId, named);
      gone.push(...named.map((file) => `${TEMP_DIR_NAME}/${HANDOVER_IN_DIR_NAME}/${file}`));
    }
    const answers = join(temp, ANSWERS_DIR_NAME);
    if (await lstat(answers).catch(() => undefined)) {
      await trashParts(
        temp,
        [ANSWERS_DIR_NAME],
        this.options.paths.worktreeTrashDir,
        taskId,
        this.options.deleteInBackground,
      );
      gone.push(`${TEMP_DIR_NAME}/${ANSWERS_DIR_NAME}`);
    }
    return gone;
  }

  /** The task's kept folder, owner-only, with its note and entry written. */
  private async folderFor(taskId: string, closedAt: number): Promise<string> {
    const record = this.options.tasks.get(taskId);
    const key = record?.key ?? taskId;
    const dir = join(this.folder(), folderName(key));
    await mkdir(dir, { recursive: true, mode: 0o700 });
    const until = closedAt + KEPT_FILES_MS[this.options.length()];
    // In the language the app speaks now: a person reads it in their own file browser.
    const note = [
      `${key}: ${record?.title ?? ""}`.trimEnd(),
      "",
      m.taskKeptAboutWhat(),
      m.taskKeptAboutRecord(),
      m.taskKeptAboutClosed({ closed: formatDate(closedAt, { dateStyle: "long" }) }),
      Number.isFinite(until)
        ? m.taskKeptAboutUntil({ until: formatDate(until, { dateStyle: "long" }) })
        : m.taskKeptAboutForever(),
      "",
    ].join("\n");
    writeFileSync(join(dir, NOTE_FILE), note, { mode: 0o600 });
    return dir;
  }

  private add(taskId: string, closedAt: number, bytes: number): void {
    const key = this.options.tasks.get(taskId)?.key ?? taskId;
    const earlier = this.entries.get(key);
    // A task closed again keeps its earlier files with its newest close.
    const entry: KeptEntry = {
      taskId,
      key,
      closedAt: Math.max(earlier?.closedAt ?? closedAt, closedAt),
      bytes: (earlier?.bytes ?? 0) + bytes,
    };
    this.entries.set(key, entry);
    writeFileSync(
      join(this.options.paths.keptFilesDir, folderName(key), ENTRY_FILE),
      `${JSON.stringify(entry)}\n`,
      { mode: 0o600 },
    );
    this.write();
  }

  private read(): Map<string, KeptEntry> {
    const dir = this.options.paths.keptFilesDir;
    try {
      const parsed = indexSchema.parse(JSON.parse(readFileSync(join(dir, INDEX_FILE), "utf8")));
      return new Map(parsed.entries.map((entry) => [entry.key, entry]));
    } catch {
      // No index, or one a crash cut short: each kept folder's own entry still says it.
    }
    const entries = new Map<string, KeptEntry>();
    let names: string[];
    try {
      names = readdirSync(dir);
    } catch {
      return entries;
    }
    for (const name of names) {
      try {
        if (!lstatSync(join(dir, name)).isDirectory()) continue;
        const entry = entrySchema.parse(
          JSON.parse(readFileSync(join(dir, name, ENTRY_FILE), "utf8")),
        );
        entries.set(entry.key, entry);
      } catch {
        // A folder without an entry was not written by this class; it stays for the person.
      }
    }
    return entries;
  }

  private write(): void {
    const dir = this.folder();
    const path = join(dir, INDEX_FILE);
    const next = `${path}.next`;
    writeFileSync(next, `${JSON.stringify({ entries: [...this.entries.values()] })}\n`, {
      mode: 0o600,
    });
    renameSync(next, path);
  }
}

/** `name` inside `dir`, or `name-2`, `name-3`... when a part of that name is already kept there. */
async function freeName(dir: string, name: string): Promise<string> {
  for (let n = 1; ; n++) {
    const candidate = join(dir, n === 1 ? name : `${name}-${n}`);
    if (!(await lstat(candidate).catch(() => undefined))) return candidate;
  }
}
