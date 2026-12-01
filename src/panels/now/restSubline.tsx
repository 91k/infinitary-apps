import { WORKING_REST_TITLES, type WorkingRest } from "@infinitary/ui";
import type { NowRow } from "./rows";

/** A rest's sub-line in Working, above the trees that rest that way. */
export function RestSubline({ rest }: { rest: WorkingRest }) {
  return (
    <div data-now-subline={rest} className="subline">
      {WORKING_REST_TITLES[rest]}
    </div>
  );
}

/** Each rest's first row, which its sub-line goes above (`rowsOf` lists a rest's rows together). */
export function restStartsOf(rows: readonly NowRow[]): ReadonlyMap<string, WorkingRest> {
  const starts = new Map<string, WorkingRest>();
  let last: WorkingRest | undefined;
  for (const row of rows) {
    if (row.rest && row.rest !== last) starts.set(row.task.id, row.rest);
    last = row.rest;
  }
  return starts;
}
