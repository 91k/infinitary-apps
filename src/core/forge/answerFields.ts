/**
 * The fields a read keeps of its answer (`github_read`'s `fields`,
 * docs/forge.md, "The gateway"): each a dot path such as `user.login`, so a
 * task can read the facts it needs - an issue's state, labels and author -
 * without the words around them, such as a body anyone may write, ever
 * reaching its model. A path walks objects by key and maps over every list on
 * its way, so `labels.name` keeps each label's name. A path that ends on an
 * object or a list keeps it whole, and a `null` on the way stays `null`, since
 * it says there is nothing there.
 */

/** Each wanted key, to the rest of its path, or to the whole path it ends. */
type FieldTree = Map<string, FieldTree | string>;

export type KeptFields = {
  /** The answer with only the wanted fields; `undefined` when it is neither an object nor a list. */
  kept: unknown;
  /** Each asked path that matched nothing in the answer, in the order asked. */
  unmatched: string[];
};

/** Why `fields` cannot be read as dot paths, or `undefined` when every one can. */
export function fieldsRefusal(fields: readonly string[]): string | undefined {
  if (fields.length === 0)
    // i18n-exempt: served to the crewmate as a tool answer
    return "fields names at least one field, such as state. Nothing was read.";
  const bad = fields.find((field) => field.split(".").some((part) => part === ""));
  return bad === undefined
    ? undefined
    : // i18n-exempt: served to the crewmate as a tool answer
      `fields are dot paths such as user.login, and ${JSON.stringify(bad)} has an empty part. Nothing was read.`;
}

/** The answer with only `fields` kept; call `fieldsRefusal` first. */
export function keepFields(answer: unknown, fields: readonly string[]): KeptFields {
  const tree: FieldTree = new Map();
  for (const field of fields) {
    const parts = field.split(".");
    let node = tree;
    for (const [index, part] of parts.entries()) {
      const next = node.get(part);
      // A shorter path keeps its whole value, so a longer one under it adds nothing.
      if (typeof next === "string") break;
      if (index === parts.length - 1) {
        node.set(part, field);
        break;
      }
      const child: FieldTree = next ?? new Map();
      node.set(part, child);
      node = child;
    }
  }
  const matched = new Set<string>();
  const kept = keep(answer, tree, matched);
  // A path under a shorter one was matched wherever the shorter one was.
  const covered = (field: string) =>
    [...matched].some((whole) => field === whole || field.startsWith(`${whole}.`));
  return { kept, unmatched: fields.filter((field) => !covered(field)) };
}

function keep(value: unknown, tree: FieldTree, matched: Set<string>): unknown {
  if (value === null) {
    for (const field of leaves(tree)) matched.add(field);
    return null;
  }
  if (Array.isArray(value)) {
    if (value.length === 0) for (const field of leaves(tree)) matched.add(field);
    return value.flatMap((item) => {
      const kept = keep(item, tree, matched);
      return kept === undefined ? [] : [kept];
    });
  }
  if (typeof value !== "object") return undefined;
  // fromEntries defines each key as its own field, so an answer's "__proto__" stays a field.
  return Object.fromEntries(
    Object.entries(value).flatMap(([key, item]) => {
      const wanted = tree.get(key);
      if (wanted === undefined) return [];
      if (typeof wanted === "string") {
        matched.add(wanted);
        return [[key, item]];
      }
      const kept = keep(item, wanted, matched);
      return kept === undefined ? [] : [[key, kept]];
    }),
  );
}

function leaves(tree: FieldTree): string[] {
  return [...tree.values()].flatMap((node) => (typeof node === "string" ? [node] : leaves(node)));
}
