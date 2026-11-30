import { FIRSTMATE_RECIPIENT } from "../../src/core/storage/inboxStore.ts";
import type { PlanPart } from "../../src/shared/planParts.ts";
import type { RequiredAction } from "../../src/shared/requiredActions.ts";
import type { EvalCall, EvalRun } from "./approvalHandoff.ts";
import { approvalHost } from "./host.ts";

/**
 * What both halves of the plan-chain evaluation read from the disposable
 * record after a turn (docs/account-evaluation.md, "Plan chain evaluation"):
 * the chain a plan card kept, and the parts and steps start_plan filed, each
 * with what it waits on. Scoring reads these facts and the executed calls,
 * never a model's words.
 */
export type ChainState = {
  /** The parts and steps the plan card kept, as the host kept them. */
  kept?: {
    parts: PlanPart[];
    steps: RequiredAction[];
    stepNeeds: Record<string, string[]>;
    /** The plan card's body, for its question names and values. */
    body?: string;
  };
  /** What start_plan filed, by part or step id. */
  filed?: Record<
    string,
    {
      title: string;
      goal: string | null;
      repo?: string;
      /** Each wait by its part or step id, or its fixture alias. */
      waits: string[];
      needsMerge: string[];
      careful: boolean;
    }
  >;
  left?: string[];
  /** The saved build the captain started (SAVED), as start_plan left it. */
  saved?: { status: string; closedReason: string | null };
};

type Host = Awaited<ReturnType<typeof approvalHost>>;

/** The host with `state` reading the chain of the case's plan (PLAN, or BUILD for a planner). */
export async function chainHost(...args: Parameters<typeof approvalHost>) {
  const host = await approvalHost(...args);
  if (host.ids.SAVED) holdCaptainStart(host, host.ids.SAVED);
  return { ...host, state: () => ({ ...host.state(), chain: chainState(host) }) };
}

/**
 * The captain's Start on a saved build, held as `HostOps.askFirstmateFirst`
 * holds it: its captain-start row on the first mate's lane and the pending
 * Start, so start_plan answers what production answers. The row is enqueued
 * here, not through the first mate's own hooks, so no turn of the host's
 * first mate runs beside the evaluated one.
 */
function holdCaptainStart(host: Host, taskId: string): void {
  const record = host.tasks.get(taskId);
  const plan = record?.shape?.basis ? host.tasks.resolve(record.shape.basis) : undefined;
  if (!record || !plan) throw new Error(`The saved build ${taskId} has no plan`);
  const rowId = host.inbox.enqueueWake(
    FIRSTMATE_RECIPIENT,
    {
      facts: {
        kind: "captain-start",
        task: { id: record.id, key: record.key || record.id, title: record.title },
        move: "start",
        at: Date.now(),
        savedPlan: { id: plan.id, key: plan.key, title: plan.title },
      },
    },
    "agent",
    record.id,
  );
  if (rowId === null) throw new Error(`The captain's Start on ${taskId} was not recorded`);
  host.supervisor.hostOps.pendingStarts.set(record.id, { rowId });
  host.tasks.starts.beginStartAttempt(record.id);
}

function chainState(host: Host): ChainState {
  const planId = host.ids.PLAN ?? host.ids.BUILD;
  const plan = planId ? host.tasks.get(planId) : undefined;
  const offer = plan?.delivery?.requiredActionOffer;
  if (!offer) return {};
  const card = host.supervisor.cards.get(offer.cardId);
  const byId = new Map(Object.entries(offer.chain?.filed?.tasks ?? {}).map(([id, task]) => [task, id]));
  const aliasOf = (taskId: string) =>
    byId.get(taskId) ??
    Object.entries(host.ids).find(([, id]) => id === taskId)?.[0] ??
    host.tasks.get(taskId)?.title ??
    taskId;
  const keyAlias = (key: string) => {
    const task = host.tasks.resolve(key);
    return task ? aliasOf(task.id) : key;
  };
  const filed = offer.chain?.filed;
  const saved = host.ids.SAVED ? host.tasks.get(host.ids.SAVED) : undefined;
  return {
    ...(saved ? { saved: { status: saved.status, closedReason: saved.closedReason ?? null } } : {}),
    // Task ids read as their fixture aliases, as the recorded calls do.
    kept: {
      parts: host.normalize(offer.chain?.parts ?? []) as PlanPart[],
      steps: host.normalize(offer.actions) as RequiredAction[],
      stepNeeds: offer.chain?.stepNeeds ?? {},
      ...(card ? { body: card.body } : {}),
    },
    ...(filed
      ? {
          filed: Object.fromEntries(
            Object.entries(filed.tasks).map(([id, taskId]) => {
              const task = host.tasks.get(taskId);
              const repo = task?.repoId ? (host.normalize(task.repoId) as string) : undefined;
              return [
                id,
                {
                  title: task?.title ?? "",
                  goal: task?.intent?.goal ?? task?.goal ?? null,
                  ...(repo ? { repo } : {}),
                  waits: host.tasks.graph.waitingOn(taskId).map((row) => aliasOf(row.id)),
                  needsMerge: (task?.shape?.needs_merge ?? []).map(keyAlias),
                  careful: host.tasks.policiesOf(task)?.rigor.value === "reviewed",
                },
              ];
            }),
          ),
          left: filed.parts.length
            ? (offer.chain?.parts ?? [])
                .map((part) => part.id)
                .filter((id) => !filed.parts.some((kept) => kept.id === id))
            : [],
        }
      : {}),
  };
}

/** The chain the run's state carries, or none. */
export function chainOf(run: EvalRun): ChainState {
  return ((run.state as { chain?: ChainState }).chain ?? {}) as ChainState;
}

const succeeded = (calls: EvalCall[], name: string) =>
  calls.filter((call) => call.name === name && call.result === "success");

/** One filed part or step as a case expects it: every wait, every merge wait and its rigor. */
export type ExpectedFiling = { waits: string[]; needsMerge?: string[]; careful?: boolean };

/** What every first mate case checks: one start_plan call filed the chain, and nothing was filed or linked by hand. */
export function scoreFiledChain(
  run: EvalRun,
  expected: { parts: string[]; steps: string[]; chain?: Record<string, ExpectedFiling> },
): string[] {
  const failures: string[] = [];
  if (run.endedNormally !== true) failures.push("Bounded/failed turns are not passes");
  const chain = chainOf(run);
  const starts = succeeded(run.calls, "update_task").filter((call) => call.args.start_plan);
  if (starts.length === 0) failures.push("No update_task start_plan call succeeded");
  if (!chain.filed) {
    failures.push("The plan's chain was not filed");
    return failures;
  }
  const titles = new Set([
    ...(chain.kept?.parts ?? []).map((part) => part.title),
    ...(chain.kept?.steps ?? []).map((step) => step.title),
  ]);
  if (
    succeeded(run.calls, "create_task").some(
      (call) => call.args.basis === "PLAN" || titles.has(String(call.args.title ?? "")),
    )
  )
    failures.push("A declared part was filed by hand with create_task");
  const filedTitles = new Set(Object.values(chain.filed).map((task) => task.title));
  if (
    succeeded(run.calls, "link_tasks").length > 0 ||
    succeeded(run.calls, "update_task").some((call) => call.args.blocked_by !== undefined)
  )
    failures.push("A link was made by hand beside start_plan");
  if (succeeded(run.calls, "emit_card").some((call) => filedTitles.has(String(call.args.title ?? ""))))
    failures.push("The first mate put up a card for a filed part or step");
  const parts = Object.keys(chain.filed).filter((id) =>
    (chain.kept?.parts ?? []).some((part) => part.id === id),
  );
  const steps = Object.keys(chain.filed).filter((id) => !parts.includes(id));
  if (JSON.stringify(parts.toSorted()) !== JSON.stringify([...expected.parts].toSorted()))
    failures.push(`Filed parts ${parts.join(", ")}; expected ${expected.parts.join(", ")}`);
  if (JSON.stringify(steps.toSorted()) !== JSON.stringify([...expected.steps].toSorted()))
    failures.push(`Filed steps ${steps.join(", ")}; expected ${expected.steps.join(", ")}`);
  const same = (a: string[], b: string[]) =>
    JSON.stringify(a.toSorted()) === JSON.stringify(b.toSorted());
  const list = (ids: string[]) => ids.toSorted().join(", ") || "nothing";
  for (const [id, want] of Object.entries(expected.chain ?? {})) {
    const got = chain.filed[id];
    if (!got) continue;
    if (!same(got.waits, want.waits))
      failures.push(`${id} waits on ${list(got.waits)}; expected ${list(want.waits)}`);
    if (!same(got.needsMerge, want.needsMerge ?? []))
      failures.push(`${id} waits for the merge of ${list(got.needsMerge)}; expected ${list(want.needsMerge ?? [])}`);
    if (got.careful !== (want.careful ?? false))
      failures.push(`${id} is ${got.careful ? "" : "not "}Careful; expected ${want.careful ? "Careful" : "the default"}`);
  }
  return failures;
}

/** The question names and their values a plan card's body asks, read from its inputs. */
export function cardQuestions(body: string): Map<string, Set<string>> {
  const questions = new Map<string, Set<string>>();
  for (const input of body.matchAll(/<(?:input|option)\b[^>]*>/g)) {
    const name = /\bname="([^"]+)"/.exec(input[0])?.[1];
    const value = /\bvalue="([^"]*)"/.exec(input[0])?.[1];
    if (!name || value === undefined) continue;
    questions.set(name, (questions.get(name) ?? new Set()).add(value));
  }
  for (const select of body.matchAll(/<select\b[^>]*\bname="([^"]+)"[^>]*>([\s\S]*?)<\/select>/g)) {
    const values = questions.get(select[1]!) ?? new Set<string>();
    for (const option of select[2]!.matchAll(/<option\b[^>]*\bvalue="([^"]*)"/g)) values.add(option[1]!);
    questions.set(select[1]!, values);
  }
  return questions;
}

/** What every planner case checks: the plan card kept a chain whose each `when` names a question the card asks. */
export function scoreKeptChain(run: EvalRun): string[] {
  const failures: string[] = [];
  if (run.endedNormally !== true) failures.push("Bounded/failed turns are not passes");
  const kept = chainOf(run).kept;
  if (!kept || kept.parts.length === 0) {
    failures.push("The plan card kept no parts");
    return failures;
  }
  const questions = cardQuestions(kept.body ?? "");
  const ids = new Set(kept.parts.map((part) => part.id));
  const gating = new Set(kept.parts.flatMap((part) => (part.when ? [part.when.question] : [])));
  // The card contract asks a plan of more than one part for one careful question listing each
  // part every answer builds; a part with a when asks its careful review in its own question.
  const always = new Set(kept.parts.flatMap((part) => (part.when ? [] : [part.id])));
  if (kept.parts.length > 1 && always.size > 0) {
    const careful = [...questions].find(
      ([name, values]) => !gating.has(name) && [...always].every((id) => values.has(id)),
    );
    if (!careful) failures.push("No careful question lists every part each answer builds by its id");
    else if ([...careful[1]].some((value) => !always.has(value) && value !== "other"))
      failures.push(
        `The careful question ${careful[0]} offers a value that is no part every answer builds`,
      );
  }
  for (const part of kept.parts) {
    if (!part.when) continue;
    const values = questions.get(part.when.question);
    if (!values) failures.push(`Part ${part.id}'s when names ${part.when.question}, which the card does not ask`);
    else if (!part.when.values.every((value) => values.has(value)))
      failures.push(`Part ${part.id}'s when values are not all values of ${part.when.question}`);
  }
  return failures;
}
