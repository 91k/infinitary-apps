import { type DomNode, ELEMENT_TYPES, NON_COPY, textOf } from "@shared/cardHeadings";
import { type Said, type SaidPart, said, saidMark, saidPart } from "@shared/i18n/said";
import type { PlanNeed, PlanPart } from "@shared/planParts";
import type { RequiredAction } from "@shared/requiredActions";
import { effectiveTaskPolicies } from "@shared/taskPolicies";
import { parseDocument } from "htmlparser2";
import type { TaskRecord } from "../storage/taskRecords";
import {
  CAREFUL_TICKS_NAME,
  drawsCarefulTicks,
  needWaitsForMerge,
  partRepoId,
} from "../tasks/planChain";
import { TaskGraph } from "../tasks/taskGraph";
import { escapeCardText } from "./cardText";
import type { CrewSupervisorOptions } from "./crewSupervisorOptions";

/**
 * When each part and step of a plan starts, drawn by the host at the start of
 * a plan card's body, under the "Steps only you can do" lead, from what the
 * card declares (docs/task-graph.md, "An approved plan's chain"; design skill
 * ResponseCard, "When each part starts"). A part starts when the graph's
 * ready query would start what start_plan files for it: every wait holds
 * until its work is done, which for change work is its merge, except that on
 * batched pull requests an approved need in the same project starts it at
 * that approval, once that need's own chain carries every other approved
 * need (`TaskGraph.approvedBase`). A part's outside event (`waits_for`) is
 * one more wait, read in its `why` words. A step's card shows once every task it
 * waits on is done (`captainActionReady`). Each line is a saved fact
 * (`saidMark`), so the Mac and the phone word it in their own language. A
 * card that declares no parts gets no strip: the empty string.
 *
 * On a card of two or more parts each part's row also carries its careful
 * review tick, one checkbox named `careful` whose value is the part's id, so
 * careful review is asked apart from every question's options and beside
 * the condition that builds the part (INF-7994, the captain's "careful
 * review vs not is an orthogonal choice"). A part whose planner gave a
 * `review` reason arrives ticked and marked recommended, its reason under
 * it. The ticks form one question whose prompt is the hidden group label;
 * `carefulFromAnswers` reads its answer, and a tick on a part the answers
 * leave out files nothing.
 */
export function planPartsStrip(
  { tasks, repos }: Pick<CrewSupervisorOptions, "tasks" | "repos">,
  planId: string,
  input: { body?: string; planParts?: PlanPart[]; requiredActions?: RequiredAction[] },
): string {
  const parts = input.planParts ?? [];
  if (!parts.length) return "";
  const planRepo = tasks.get(planId)?.repoId ?? undefined;
  const steps = new Map((input.requiredActions ?? []).map((step) => [step.id, step]));
  const byId = new Map(parts.map((part) => [part.id, part]));
  const labels = choiceLabels(input.body ?? "");
  const line = (fact: Said, attributes = "") => saidMark(fact, "p", attributes);
  const repoOf = (part: PlanPart) => partRepoId(repos, part, planRepo);
  // Each row is numbered, so a part names another by its number.
  const named = (id: string) => ({ part: String([...byId.keys()].indexOf(id) + 1) });
  const policiesOf = (part: PlanPart) => {
    if (part.kind === "plan") return null;
    const repoId = repoOf(part);
    return effectiveTaskPolicies(
      { kind: "work", status: "open", shape: {} },
      repoId ? repos.get(repoId) : undefined,
    );
  };
  // What clears a wait on an existing task, read as the graph reads it.
  const taskDone = (ref: string): { said: SaidPart; change?: TaskRecord } => {
    const task = tasks.resolve(ref) as TaskRecord;
    if (task.delivery?.captainAction)
      return { said: saidPart("planNeedStepDone", { title: task.title }) };
    const words = { key: task.key || ref, title: task.title };
    if (!tasks.policiesOf(task)) return { said: saidPart("planNeedTaskDone", words) };
    return { said: saidPart("planNeedTaskMerged", words), change: task };
  };
  // The work a need starts its part at the approval of on batched pull
  // requests: a part or an existing task whose merge the captain approves,
  // in the part's own project, unless the need waits for its merge.
  const approvalOf = (need: PlanNeed, from: PlanPart): Approval | undefined => {
    if (steps.has(need.on)) return undefined;
    const other = byId.get(need.on);
    if (other)
      return policiesOf(other) && !needWaitsForMerge(need, repoOf(other), repoOf(from))
        ? { key: `part:${other.id}`, part: other }
        : undefined;
    const task = tasks.resolve(need.on) as TaskRecord;
    return !task.delivery?.captainAction &&
      tasks.policiesOf(task) &&
      !needWaitsForMerge(need, task.repoId ?? undefined, repoOf(from))
      ? { key: `task:${task.id}`, task }
      : undefined;
  };
  // Whether work started at `from`'s approval carries `to`'s: a part is built
  // on the approved work it needs, and an existing task on the unmerged,
  // approved work its record names, as `TaskGraph.carriedBy` walks it.
  const carries = (from: Approval, to: string, seen = new Set<string>()): boolean => {
    if (seen.has(from.key)) return false;
    seen.add(from.key);
    if (from.part)
      return from.part.needs.some((need) => {
        const under = approvalOf(need, from.part as PlanPart);
        return under !== undefined && (under.key === to || carries(under, to, seen));
      });
    const under = from.task ? tasks.graph.unmergedBuiltOn(from.task)?.task : undefined;
    if (!under || tasks.isClosed(under) || !TaskGraph.approvedToMerge(under)) return false;
    const next = { key: `task:${under.id}`, task: under };
    return next.key === to || carries(next, to, seen);
  };
  const list = (none: Said, one: (need: SaidPart) => Said, all: Said, needs: SaidPart[]): string =>
    needs.length === 0
      ? line(none)
      : needs.length === 1
        ? line(one(needs[0] as SaidPart))
        : `${line(all)}<ul>${needs.map((need) => `<li>${saidMark(need as Said)}</li>`).join("")}</ul>`;

  const ticks = drawsCarefulTicks(parts);
  const partRows = parts.map((part, at) => {
    const batched = policiesOf(part)?.delivery.value === "queue-pr";
    const approvals: Approval[] = [];
    const needs = part.needs.map((need): SaidPart => {
      const step = steps.get(need.on);
      if (step) return saidPart("planNeedStepDone", { title: step.title });
      const other = byId.get(need.on);
      if (other) {
        if (!policiesOf(other)) return saidPart("planNeedPartDone", named(other.id));
        const approval = batched ? approvalOf(need, part) : undefined;
        if (!approval) return saidPart("planNeedPartMerged", named(other.id));
        approvals.push(approval);
        return saidPart("planNeedPartApproved", named(other.id));
      }
      const { said: done, change } = taskDone(need.on);
      if (!change) return done;
      const approval = batched ? approvalOf(need, part) : undefined;
      if (!approval) return done;
      approvals.push(approval);
      return saidPart("planNeedTaskApproved", { key: change.key || need.on, title: change.title });
    });
    // startPlan files such a part held until its event comes, whatever its needs.
    if (part.waits_for) needs.push(saidPart("planNeedEvent", { event: part.waits_for.why }));
    // The graph starts a part at one approval only, the one whose chain
    // carries the rest; with none such, all but one must merge first.
    const carried = approvals.some((base) =>
      approvals.every((other) => other.key === base.key || carries(base, other.key)),
    );
    const starts = list(
      said("planPartStartsAtApproval"),
      (need) => said("planPartStartsAfter", { need }),
      said(
        approvals.length > 1 && !carried
          ? "planPartStartsAfterAllButOne"
          : "planPartStartsAfterAll",
      ),
      needs,
    );
    const onlyIf = part.when
      ? line(
          said("planPartOnlyIf", {
            choice: part.when.values
              .map((value) => labels.get(`${part.when?.question}\u0000${value}`) ?? value)
              .join(" / "),
          }),
          "data-inf-plan-only-if",
        )
      : "";
    const plans = part.kind === "plan" ? line(said("planPartPlansFirst")) : "";
    const careful = ticks ? carefulTick(part, String(at + 1)) : "";
    return row(part.id, String(at + 1), part.title, `${starts}${onlyIf}${plans}${careful}`);
  });

  const stepRows = [...steps.values()].map((step) => {
    const needs = step.prerequisites.map((ref): SaidPart => {
      const part = byId.get(ref);
      if (part)
        return policiesOf(part)
          ? saidPart("planNeedPartMerged", named(part.id))
          : saidPart("planNeedPartDone", named(part.id));
      return taskDone(ref).said;
    });
    return row(
      step.id,
      "",
      step.title,
      list(
        said("planStepAsksAtApproval"),
        (need) => said("planStepAsksAfter", { need }),
        said("planStepAsksAfterAll"),
        needs,
      ),
    );
  });
  const rows = `<ol>${[...partRows, ...stepRows].join("")}</ol>`;
  const shown = ticks
    ? // i18n-exempt: element attributes; the words inside come from the catalog
      `${saidMark(said("planPartsCareful"), "span", `id="${CAREFUL_PROMPT_ID}" hidden`)}<div role="group" aria-labelledby="${CAREFUL_PROMPT_ID}">${rows}</div>`
    : rows;
  return `<section class="inf-plan-parts" data-inf-plan-parts>${saidMark(said("planPartsLead"), "div", 'class="inf-plan-parts-k"')}${shown}</section>`;
}

/** The hidden words the ticks' group is labelled by: the question's prompt. */
const CAREFUL_PROMPT_ID = "inf-plan-careful-prompt";

function carefulTick(part: PlanPart, number: string): string {
  const recommended = part.review ? " checked data-inf-recommended" : "";
  const why = part.review
    ? `<p class="inf-plan-careful-why">${escapeCardText(part.review)}</p>`
    : "";
  return `<label class="inf-plan-careful"><input type="checkbox" name="${CAREFUL_TICKS_NAME}" value="${escapeCardText(part.id)}"${recommended}> ${saidMark(said("planPartCareful", { part: number }))}</label>${why}`;
}

function row(id: string, number: string, title: string, lines: string): string {
  return `<li data-inf-plan-part="${escapeCardText(id)}"><span class="inf-plan-part-n">${number}</span><div><strong>${escapeCardText(title)}</strong>${lines}</div></li>`;
}

/**
 * Why a plan card's own words ask careful review where the app now asks it
 * itself (INF-7994): a part declaring `when.careful`, which offers careful
 * review as one more option of its question, or on a card of two or more
 * parts, a part whose `when` names the ticks' answer, a body control named
 * as the app's ticks, or a checkbox question, not one a part's `when` names,
 * whose options are part ids. Undefined when none.
 */
export function carefulAskRefusal(parts: readonly PlanPart[], body: string): string | undefined {
  const offered = parts.find((part) => part.when?.careful?.length);
  if (offered)
    // i18n-exempt: a refusal served to the model that declares the chain, never shown to a person
    return `part ${offered.id} declares when.careful, which offers careful review as an option of its question. Careful review is never an option of another question: drop when.careful and the careful option, and give the part a review reason if you recommend a careful review of it. The app draws a careful review tick on each part's row.`;
  if (!drawsCarefulTicks(parts)) return undefined;
  const gate = parts.find((part) => part.when?.question === CAREFUL_TICKS_NAME);
  if (gate)
    // i18n-exempt: a refusal served to the model that declares the chain, never shown to a person
    return `part ${gate.id}'s when names ${CAREFUL_TICKS_NAME}, the answer of the app's careful review ticks, so a careful review tick would decide whether the part is built. Name the question that chooses the approach instead.`;
  const ids = new Set(parts.map((part) => part.id));
  const gating = new Set(parts.flatMap((part) => (part.when ? [part.when.question] : [])));
  const boxes = new Map<string, string[]>();
  const walk = (nodes: DomNode[]): void => {
    for (const node of nodes as LabelNode[]) {
      if (!ELEMENT_TYPES.has(node.type)) continue;
      const attrs = node.attribs ?? {};
      const tag = node.name?.toLowerCase() ?? "";
      if (["input", "select", "textarea"].includes(tag) && attrs.name === CAREFUL_TICKS_NAME)
        boxes.set(CAREFUL_TICKS_NAME, [""]);
      if (tag === "input" && attrs.type?.toLowerCase() === "checkbox" && attrs.name)
        if (!("data-inf-write-in" in attrs))
          boxes.set(attrs.name, [...(boxes.get(attrs.name) ?? []), attrs.value ?? "on"]);
      walk(node.children ?? []);
    }
  };
  walk(parseDocument(body, { decodeEntities: true }).children as unknown as DomNode[]);
  const list = [...boxes].find(
    ([name, values]) =>
      name === CAREFUL_TICKS_NAME ||
      (!gating.has(name) && values.length > 0 && values.every((value) => ids.has(value))),
  );
  return list
    ? // i18n-exempt: a refusal served to the model that declares the chain, never shown to a person
      `the body asks careful review in its own question ${list[0]}. On a card of two or more parts the app draws a careful review tick on each part's row: drop that question, and give each part you recommend a careful review of a review reason.`
    : undefined;
}

/** Work a part may start at the approval of, keyed by kind and id. */
type Approval = { key: string; part?: PlanPart; task?: TaskRecord };

type LabelNode = DomNode & { attribs?: Record<string, string>; parent?: LabelNode | null };

/**
 * Each choice option's words in a body, by its control name and value: the
 * label it sits in or that names its id, or a select option's own words, so
 * a part's condition reads as the captain's option rather than its value.
 */
function choiceLabels(body: string): Map<string, string> {
  const document = parseDocument(body, { decodeEntities: true });
  const words = (node: DomNode) => textOf(node).replace(/\s+/g, " ").trim();
  const byFor = new Map<string, string>();
  const inputs: { node: LabelNode; label?: string }[] = [];
  const out = new Map<string, string>();
  const walk = (nodes: DomNode[], label: string | undefined): void => {
    for (const node of nodes as LabelNode[]) {
      if (!ELEMENT_TYPES.has(node.type)) continue;
      const tag = node.name?.toLowerCase() ?? "";
      if (NON_COPY.has(tag)) continue;
      const attrs = node.attribs ?? {};
      if (tag === "label") {
        const text = words(node);
        if (attrs.for) byFor.set(attrs.for, text);
        walk(node.children ?? [], text);
        continue;
      }
      if (tag === "input" && attrs.name) inputs.push({ node, ...(label ? { label } : {}) });
      if (tag === "select" && attrs.name)
        for (const option of node.children ?? []) {
          const opt = option as LabelNode;
          if (opt.name?.toLowerCase() !== "option") continue;
          const text = words(opt);
          out.set(`${attrs.name}\u0000${opt.attribs?.value ?? text}`, text);
        }
      walk(node.children ?? [], label);
    }
  };
  walk(document.children as unknown as DomNode[], undefined);
  for (const { node, label } of inputs) {
    const attrs = node.attribs ?? {};
    const text = label ?? (attrs.id ? byFor.get(attrs.id) : undefined);
    if (text) out.set(`${attrs.name}\u0000${attrs.value ?? "on"}`, text);
  }
  return out;
}
