import type { AppDatabase } from "./db";

/**
 * Computer cleanup starts off on a new install (docs/saved-data-compatibility.md,
 * "Computer cleanup on a profile from before it started off"): a profile that
 * ran a version from before keeps it as it read, on unless its saved switches
 * turned it off. Its `runbooks` row gains `computer-cleanup: true` when it
 * names no switch for it, or holds only that when there was no row; a saved
 * switch, every other one and a row that is not a JSON object are left as
 * they are. A new profile gets nothing and starts it off. Removing the entry
 * undoes it.
 */
export const computerCleanupStaysOn = (db: AppDatabase, fresh: boolean): void => {
  if (fresh) return;
  db.prepare(
    `INSERT INTO settings (key, value) VALUES ('runbooks', '{"computer-cleanup":true}')
      ON CONFLICT(key) DO UPDATE SET value = json_insert(settings.value, '$."computer-cleanup"', json('true'))
      WHERE json_valid(settings.value) AND json_type(settings.value) = 'object'`,
  ).run();
};
