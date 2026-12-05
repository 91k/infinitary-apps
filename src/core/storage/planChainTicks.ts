import type { AppDatabase } from "./db";

/** The answer name of the app's careful review ticks, frozen as this migration wrote it. */
const TICKS = "careful";

type SavedPart = {
  id: string;
  when?: { question: string; values: string[]; careful?: string[] };
};
type SavedAnswer = { name: string; values: string[]; changed: boolean; labels?: string[] };
type SavedOffer = {
  cardId?: string;
  chain?: { parts?: SavedPart[]; rowTicks?: true; filed?: unknown };
};

/**
 * Plan chains saved without row ticks (docs/saved-data-compatibility.md,
 * "Plan chains saved before the careful review ticks"). Each chain start_plan
 * has not filed, kept by a plan card the app drew no ticks on, is carried
 * into the tick reading, so careful review is read from the `careful` answer
 * alone:
 *
 * - an answered card: what the older readings made of the captain's answers
 *   (the first answer, not a part's condition, whose every value is a part id,
 *   and each part whose own condition's answer holds one of its `careful`
 *   values) becomes the card's `careful` answer, and the chain is stamped;
 * - an open card of two or more parts: its own careful checkbox list is
 *   renamed to `careful`, and the chain is stamped;
 * - an open card that offers careful review as an option of a part's question
 *   (`when.careful`), or whose careful list would take the name of a part's
 *   condition named `careful`, cannot be carried, so it is retired as a
 *   closed card's `obsolete`, as a dropped task's cards are, and its task's
 *   history says why.
 *
 * A chain whose reading is empty is left as it is: an unticked chain reads
 * none. Reversible: each changed offer, card answer and card body is kept
 * first in `plan_chain_tick_backfill`, its source naming the column.
 */
export function stampPlanChainTicks(db: AppDatabase): void {
  // i18n-exempt: SQL, never shown to a person
  db.exec(`CREATE TABLE IF NOT EXISTS plan_chain_tick_backfill (
    source TEXT NOT NULL,
    row_id TEXT NOT NULL,
    original TEXT,
    migrated_at INTEGER NOT NULL,
    PRIMARY KEY (source, row_id)
  )`);
  const now = Date.now();
  // i18n-exempt: SQL, never shown to a person
  const keep = db.prepare("INSERT OR IGNORE INTO plan_chain_tick_backfill VALUES (?, ?, ?, ?)");
  // i18n-exempt: SQL, never shown to a person
  const offers = db
    .prepare(
      `SELECT task_id, required_action_offer_json AS offer FROM task_permissions
       WHERE json_valid(required_action_offer_json)
         AND json_type(required_action_offer_json, '$.chain.parts') = 'array'
         AND json_type(required_action_offer_json, '$.chain.filed') IS NULL
         AND json_type(required_action_offer_json, '$.chain.rowTicks') IS NULL`,
    )
    .all() as { task_id: string; offer: string }[];
  // i18n-exempt: SQL, never shown to a person
  const cardOf = db.prepare(
    "SELECT id, body, resolved_at, answers_json FROM cards WHERE id = ? AND task_id = ?",
  );
  // i18n-exempt: SQL, never shown to a person
  const writeOffer = db.prepare(
    "UPDATE task_permissions SET required_action_offer_json = ? WHERE task_id = ?",
  );
  // i18n-exempt: SQL, never shown to a person
  const writeAnswers = db.prepare("UPDATE cards SET answers_json = ? WHERE id = ?");
  // i18n-exempt: SQL, never shown to a person
  const writeBody = db.prepare("UPDATE cards SET body = ? WHERE id = ?");
  // i18n-exempt: SQL, never shown to a person
  const retire = db.prepare(
    "UPDATE cards SET resolved_at = ?, chosen_action = 'obsolete' WHERE id = ? AND resolved_at IS NULL",
  );
  // i18n-exempt: the step's status line, saved once in English as earlier migrations' lines are
  const event = db.prepare(
    `INSERT INTO task_events (task_id, at, actor, kind, text, data_json, feed)
     VALUES (?, ?, 'host', 'status', 'the plan card offered careful review as an option of a question, which the app no longer reads; it was retired so the plan can be asked again with a careful review tick on each part''s row', NULL, 0)`,
  );
  const stamp = (taskId: string, offer: SavedOffer, saved: string, parts: SavedPart[]) => {
    keep.run("required_action_offer_json", taskId, saved, now);
    writeOffer.run(
      JSON.stringify({ ...offer, chain: { ...offer.chain, parts, rowTicks: true } }),
      taskId,
    );
  };
  for (const row of offers) {
    let offer: SavedOffer;
    try {
      offer = JSON.parse(row.offer) as SavedOffer;
    } catch {
      continue;
    }
    const parts = offer.chain?.parts ?? [];
    if (!parts.length || !offer.cardId) continue;
    const card = cardOf.get(offer.cardId, row.task_id) as
      | { id: string; body: string; resolved_at: number | null; answers_json: string | null }
      | undefined;
    if (!card) continue;
    const gating = new Set(parts.flatMap((part) => (part.when ? [part.when.question] : [])));
    if (card.resolved_at !== null) {
      const answers = savedAnswers(card.answers_json);
      const careful = savedCareful(parts, gating, answers);
      if (!careful.length) continue;
      // A part's condition named as the ticks are moves aside, its answer with it.
      const aside = gating.has(TICKS) ? freeName(gating, answers) : undefined;
      const moved = aside
        ? parts.map((part) =>
            part.when?.question === TICKS
              ? { ...part, when: { ...part.when, question: aside } }
              : part,
          )
        : parts;
      const kept = answers.flatMap((answer) =>
        answer.name !== TICKS ? [answer] : aside ? [{ ...answer, name: aside }] : [],
      );
      keep.run("answers_json", card.id, card.answers_json, now);
      writeAnswers.run(
        JSON.stringify([...kept, { name: TICKS, values: careful, changed: true }]),
        card.id,
      );
      stamp(row.task_id, offer, row.offer, moved);
      continue;
    }
    const list =
      parts.length < 2
        ? undefined
        : carefulList(card.body, new Set(parts.map((part) => part.id)), gating);
    // A list renamed to `careful` would collide with a part's condition of that name.
    if (parts.some((part) => part.when?.careful?.length) || (list && gating.has(TICKS))) {
      retire.run(now, card.id);
      event.run(row.task_id, now);
      continue;
    }
    if (!list) continue;
    if (list !== TICKS) {
      keep.run("body", card.id, card.body, now);
      writeBody.run(renameCheckboxes(card.body, list), card.id);
    }
    stamp(row.task_id, offer, row.offer, parts);
  }
}

function savedAnswers(json: string | null): SavedAnswer[] {
  if (!json) return [];
  try {
    const parsed = JSON.parse(json) as unknown;
    return Array.isArray(parsed)
      ? parsed.filter(
          (answer): answer is SavedAnswer =>
            typeof answer?.name === "string" && Array.isArray(answer.values),
        )
      : [];
  } catch {
    return [];
  }
}

/** The careful parts as the readings before the ticks read a card's answers, frozen here. */
function savedCareful(parts: SavedPart[], gating: Set<string>, answers: SavedAnswer[]): string[] {
  const ids = new Set(parts.map((part) => part.id));
  const listed =
    answers.find(
      (answer) =>
        !gating.has(answer.name) &&
        answer.values.length > 0 &&
        answer.values.every((value) => ids.has(value)),
    )?.values ?? [];
  const own = parts.filter((part) => {
    const careful = part.when?.careful;
    if (!careful?.length) return false;
    const answer = answers.find((entry) => entry.name === part.when?.question);
    return answer?.values.some((value) => careful.includes(value)) ?? false;
  });
  return [...new Set([...listed, ...own.map((part) => part.id)])];
}

/** An answer name no part's condition or saved answer uses, for a condition moved aside. */
function freeName(gating: Set<string>, answers: SavedAnswer[]): string {
  const taken = new Set([...gating, ...answers.map((answer) => answer.name)]);
  let name = `${TICKS}-answer`;
  for (let n = 2; taken.has(name); n++) name = `${TICKS}-answer-${n}`;
  return name;
}

const INPUT = /<input\b[^>]*>/gi;

function attribute(tag: string, name: string): string | undefined {
  const hit = new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, "i").exec(tag);
  return hit ? (hit[1] ?? hit[2] ?? hit[3]) : undefined;
}

/**
 * The name of an open card's own careful list, as the reading before the
 * ticks found it in the answers: the first checkbox group, not a part's
 * condition, whose every value is a part id.
 */
function carefulList(body: string, ids: Set<string>, gating: Set<string>): string | undefined {
  const groups = new Map<string, string[]>();
  for (const [tag] of body.matchAll(INPUT)) {
    const name = attribute(tag, "name");
    if (attribute(tag, "type")?.toLowerCase() !== "checkbox" || !name) continue;
    if (/\sdata-inf-write-in\b/i.test(tag)) continue;
    groups.set(name, [...(groups.get(name) ?? []), attribute(tag, "value") ?? "on"]);
  }
  return [...groups].find(
    ([name, values]) => !gating.has(name) && values.every((value) => ids.has(value)),
  )?.[0];
}

function renameCheckboxes(body: string, from: string): string {
  return body.replace(INPUT, (tag) =>
    attribute(tag, "type")?.toLowerCase() === "checkbox" && attribute(tag, "name") === from
      ? tag.replace(/(\sname\s*=\s*)(?:"[^"]*"|'[^']*'|[^\s>]+)/i, `$1"${TICKS}"`)
      : tag,
  );
}
