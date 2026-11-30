/**
 * Where a story the app wrote sits in a description a person edited, found
 * line by line as a diff aligns two texts (docs/forge.md, the saved-story
 * publisher): the story's saved lines are aligned in order against the
 * description's, with the description's lines before and after the story
 * free, so a line a person changed, added or removed anywhere inside the
 * story, its first and last lines included, leaves the story found.
 *
 * A changed line counts as the story's own when it keeps at least half of
 * the shorter line as a shared beginning and end, the shape of an edit that
 * rewords part of a line; a line with nothing in common is a person's own
 * line beside the story. The story is found only when at least half of its
 * non-blank lines stand unchanged, and only once: two copies that align
 * equally well are no story the app can tell apart as its own.
 */

/** A shared beginning and end at least this share of the shorter line make two lines one line edited. */
const SAME_LINE = 0.5;

const similar = (a: string, b: string): boolean => {
  const shorter = Math.min(a.length, b.length);
  if (!a.trim() || !b.trim() || shorter === 0) return false;
  let prefix = 0;
  while (prefix < shorter && a[prefix] === b[prefix]) prefix++;
  let suffix = 0;
  while (suffix < shorter - prefix && a[a.length - 1 - suffix] === b[b.length - 1 - suffix])
    suffix++;
  return (prefix + suffix) / shorter >= SAME_LINE;
};

type Cell = { cost: number; start: number; kept: number };

/**
 * The story's character offsets in `body`, from the first description line
 * aligned with it to the end of the last, its line break left outside; a
 * story not found, or found twice, answers undefined.
 */
export function storyLineBounds(
  body: string,
  story: string,
): { first: number; end: number } | undefined {
  const lines: { text: string; at: number }[] = [];
  let at = 0;
  for (const raw of body.split("\n")) {
    lines.push({ text: raw.endsWith("\r") ? raw.slice(0, -1) : raw, at });
    at += raw.length + 1;
  }
  const own = story.split("\n");
  const needed = Math.ceil(own.filter((line) => line.trim()).length / 2);
  if (needed === 0) return undefined;
  const none: Cell = { cost: Number.POSITIVE_INFINITY, start: 0, kept: 0 };
  const cell = (cells: Cell[], j: number): Cell => cells[j] ?? none;
  const text = (j: number): string => lines[j]?.text ?? "";
  // Row i holds the best alignment of the story's first i lines ending before each
  // description line; the description's lines before the story cost nothing.
  let row: Cell[] = lines.map((_, j) => ({ cost: 0, start: j, kept: 0 }));
  row.push({ cost: 0, start: lines.length, kept: 0 });
  for (const line of own) {
    const first = cell(row, 0);
    const next: Cell[] = [{ ...first, cost: first.cost + 1 }];
    for (let j = 1; j <= lines.length; j++) {
      const diagonal = cell(row, j - 1);
      const same = text(j - 1) === line;
      const step = same ? 0 : similar(text(j - 1), line) ? 1 : Number.POSITIVE_INFINITY;
      // Ties keep the description's line inside the story, so a reworded edge stays the story's.
      let best: Cell = {
        cost: diagonal.cost + step,
        start: diagonal.start,
        kept: diagonal.kept + (same && line.trim() ? 1 : 0),
      };
      const missing = cell(row, j);
      if (missing.cost + 1 < best.cost) best = { ...missing, cost: missing.cost + 1 };
      const added = cell(next, j - 1);
      if (added.cost + 1 < best.cost) best = { ...added, cost: added.cost + 1 };
      next.push(best);
    }
    row = next;
  }
  const ends = row
    .map((cell, j) => ({ ...cell, end: j }))
    .filter((cell) => cell.end > cell.start && cell.kept >= needed);
  if (ends.length === 0) return undefined;
  const lowest = Math.min(...ends.map((cell) => cell.cost));
  const best = ends.filter((cell) => cell.cost === lowest);
  // Of equal alignments, the one keeping more lines unchanged, then the longer one, keeps
  // a reworded last line inside the story rather than leaving it as a person's own.
  const chosen = best.reduce((a, b) =>
    b.kept > a.kept || (b.kept === a.kept && b.end - b.start > a.end - a.start) ? b : a,
  );
  if (best.some((cell) => cell.end <= chosen.start || cell.start >= chosen.end)) return undefined;
  // Blank lines at the story's edges are the gaps around it, not the story.
  let { start, end } = chosen;
  while (end > start && !text(end - 1).trim()) end--;
  while (start < end && !text(start).trim()) start++;
  const [opening, last] = [lines[start], lines[end - 1]];
  if (start === end || !opening || !last) return undefined;
  return { first: opening.at, end: last.at + last.text.length };
}
