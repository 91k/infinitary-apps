import { z } from "zod";

/**
 * How long a closed task's working files stay, counted from its close: the
 * captain's choice in Settings → General (INF-8658's approved plan). `week`
 * is the app's rule since FI3-1199 and the default; a longer choice moves
 * the files, at the moment a week would delete them, into the Kept working
 * files folder until the time ends; `forever` keeps them until the person
 * removes them (docs/task-retention.md, "Keeping working files longer").
 */
export const KEPT_FILES_LENGTHS = ["week", "30-days", "90-days", "year", "forever"] as const;
export const keptFilesLengthSchema = z.enum(KEPT_FILES_LENGTHS);
export type KeptFilesLength = z.infer<typeof keptFilesLengthSchema>;

export const DEFAULT_KEPT_FILES_LENGTH: KeptFilesLength = "week";

const DAY_MS = 24 * 60 * 60 * 1000;

/** Milliseconds after a task's close that each length keeps its files; `forever` never ends. */
export const KEPT_FILES_MS: Readonly<Record<KeptFilesLength, number>> = {
  week: 7 * DAY_MS,
  "30-days": 30 * DAY_MS,
  "90-days": 90 * DAY_MS,
  year: 365 * DAY_MS,
  forever: Number.POSITIVE_INFINITY,
};

/** Whether a length keeps files past the week, so they move apart instead of going. */
export function keepsLonger(length: KeptFilesLength): boolean {
  return KEPT_FILES_MS[length] > KEPT_FILES_MS.week;
}

/**
 * The row's view: the chosen length, what the Kept working files folder
 * holds now, and for each length how many tasks' kept files it would delete
 * at once, so a shorter choice can say what goes before it is saved.
 */
export const keptFilesViewSchema = z.strictObject({
  length: keptFilesLengthSchema,
  bytes: z.number().int().nonnegative(),
  tasks: z.number().int().nonnegative(),
  goes: z.strictObject({
    week: z.number().int().nonnegative(),
    "30-days": z.number().int().nonnegative(),
    "90-days": z.number().int().nonnegative(),
    year: z.number().int().nonnegative(),
    forever: z.number().int().nonnegative(),
  }),
});
export type KeptFilesView = z.infer<typeof keptFilesViewSchema>;
