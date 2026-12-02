import { git } from "../workspace/git";

/**
 * The earliest tag in a project folder whose history holds `commit`, by the
 * tagged commit's committer date, optionally only among tags whose name
 * matches `pattern`; null when none does. A local git read, never stored, so
 * it cannot go stale. A commit the folder does not have also reads null:
 * git refuses `--contains` for an unknown object.
 */
export async function firstTag(
  folder: string,
  commit: string,
  pattern?: RegExp,
): Promise<string | null> {
  let listed: string;
  try {
    listed = await git(folder, [
      "for-each-ref",
      `--contains=${commit}`,
      // An annotated tag's own date is when it was made; the peeled
      // `*committerdate` is its commit's, which a lightweight tag lacks.
      "--format=%(refname:strip=2)%00%(*committerdate:unix)%00%(committerdate:unix)",
      "refs/tags",
    ]);
  } catch {
    return null;
  }
  const tags = listed
    .split("\n")
    .filter(Boolean)
    .map((line) => {
      const [name = "", peeled = "", own = ""] = line.split("\0");
      return { name, at: Number(peeled || own) };
    })
    .filter((tag) => !pattern || pattern.test(tag.name))
    // Tags on one commit share a date; numeric name order puts alpha.9 before alpha.10.
    .sort((a, b) => a.at - b.at || a.name.localeCompare(b.name, "en", { numeric: true }));
  return tags[0]?.name ?? null;
}
