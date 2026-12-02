import { randomBytes } from "node:crypto";
import type { Core } from "@core/index";
import { seedTask } from "@core/tasks/seedTask";
import * as m from "@shared/i18n/messages.generated";
import type { Scenario } from "../e2e/mockProvider";
import { clearPhoneCards } from "./phoneCrewCards";

/**
 * The phone cards-run part's fixture (docs/automation.md, "A run's card"): one
 * automation rule whose run led to three tasks of the crew's own work, each
 * asking the captain one question, which the test home's real core gathers
 * on the rule's one run card. Each row asks whether to close an issue as
 * a duplicate, keep it open or ask its reporter, the crew's pick closing it.
 * Each task runs a scripted crewmate (`phoneRunCardCrew`) that asks its row's
 * question and ends its turn, then reports once it hears the captain's choice.
 */
const RULE = "phone-harbour-intake";
const RUN_CARD = `card-run-${RULE}`;
const ISSUES = [501, 502, 503] as const;
const KEEP = "Keep it open";
const ASK = "Ask the reporter";
const REVISED = "I checked again: the reporter runs the current release.";
/** The words in a run task's prompt that `phoneRunCardCrew` answers. */
const CREW_MARKER = "as the harbour intake run asked";
const HEARD = "Heard the captain's pick.";

/**
 * The run tasks' scripted crewmate: its first turn asks its issue's question on
 * a card and ends; the turn that carries the captain's choice reports.
 */
export const phoneRunCardCrew: Scenario = () => (request) => {
  if (request.isFirstmate || !request.wantsStream || !request.body.includes(CREW_MARKER))
    return undefined;
  if (request.hasToolResults) return { text: "Waiting on the captain." };
  if (request.latestUserTail.includes("the user chose"))
    return { calls: [{ name: "report", args: { text: HEARD } }] };
  const issue = Number(/Triage issue #(\d+)/.exec(request.body)?.[1]);
  return { calls: [{ name: "emit_card", args: ask(issue) }] };
};

type Until = (predicate: () => boolean) => Promise<void>;

function ask(issue: number, extra = "") {
  return {
    id: `ask-${issue}`,
    title: `Close issue #${issue} as a duplicate?`,
    body: `<p>${question(issue)}</p>${extra ? `<p>${extra}</p>` : ""}`,
    actions: [
      { id: "close", label: "Close it", default: true },
      { id: "keep", label: KEEP, declines: true as const },
      { id: "ask", label: ASK },
    ],
  };
}

function question(issue: number): string {
  return `Issue #${issue} repeats issue #120, which the current release fixes.`;
}

/**
 * The phone part's controls. `bodies` reads every request the stand-in model has taken, where each crewmate's input
 * shows what it was told.
 */
export function phoneRunCardControls(core: Core, until: Until, bodies: () => readonly string[]) {
  const cards = core.services.supervisor.cards;
  let rows: { task: string; card: string; issue: number }[] = [];
  const runCard = () => cards.snapshot().find((card) => card.id === RUN_CARD);
  const drawn = (cardId: string) =>
    (runCard()?.body ?? "").includes(`data-inf-run-row="${cardId}"`);
  const cardOf = (task: string) =>
    cards.snapshot().find((card) => card.taskId === task && card.title.startsWith("Close issue"))
      ?.id;
  const steps = {
    /** Raises the run card with its three rows, alone on the phone, and answers its words. */
    async raise() {
      await clearPhoneCards(core);
      const tasks = core.services.tasks;
      const suffix = randomBytes(4).toString("hex");
      const started = ISSUES.map((issue) => {
        const words = `Triage issue #${issue} ${CREW_MARKER}.`;
        const task = seedTask(tasks, {
          id: `phone-run-${issue}-${suffix}`,
          title: `Triage issue #${issue}`,
          status: "queued",
          startPolicy: "on-request",
          prompt: words,
          intent: { goal: `Triage issue #${issue}`, userWords: words },
          shape: {
            kind: "unclear",
            kind_source: "none",
            internal_step: true,
            deliverable: "change",
          },
        });
        tasks.capture.saveOrigin(task.id, {
          kind: "automation",
          ruleId: RULE,
          name: "Harbour intake",
          run: 1,
        });
        return { task: task.id, issue };
      });
      // Each crewmate asks its question and ends its turn, which brings its card to the stage. One starts once the
      // last one's row is drawn, so the card draws the rows in the issues' order, which the phone test reads them in.
      for (const row of started) {
        await core.services.supervisor.starts.startQueuedNow(row.task, { audience: "captain" });
        await until(() => drawn(cardOf(row.task) ?? ""));
      }
      rows = started.map((row) => ({ ...row, card: cardOf(row.task) ?? "" }));
      const order = rows.map((row) =>
        (runCard()?.body ?? "").indexOf(`data-inf-run-row="${row.card}"`),
      );
      if (order.some((at, index) => at < 0 || (index > 0 && at < (order[index - 1] ?? 0))))
        throw new Error(
          `The run card draws its rows out of the issues' order: ${JSON.stringify(order)}`,
        );
      cards.flushBroadcast();
      return {
        title: runCard()?.title ?? "",
        questions: ISSUES.map(question),
        keep: KEEP,
        ask: ASK,
        revised: REVISED,
        send: m.cardRunSend(),
      };
    },
    /**
     * Waits until the computer's draft of the run card holds exactly these picks, by issue, on the rows the card
     * draws now, and answers each drawn row's pick: none when the row keeps the crew's pick.
     */
    async picks(want: Record<string, string | null>) {
      const read = () => {
        const card = runCard();
        const draft = core.services.cardDrafts.read().find((entry) => entry.cardId === RUN_CARD);
        const drawnRows = cards.runs.answerable(RULE, card?.offerId ?? "");
        return Object.fromEntries(
          drawnRows.map(({ drawn }) => [
            String(rows.find((row) => row.card === drawn.cardId)?.issue),
            draft?.answers.find((answer) => answer.name === drawn.field)?.values[0] ?? null,
          ]),
        );
      };
      await until(() => JSON.stringify(read()) === JSON.stringify(want)).catch(() => {
        throw new Error(
          `The run card's draft holds ${JSON.stringify(read())}, not ${JSON.stringify(want)}`,
        );
      });
      return { picks: read() };
    },
    /** The first row's task closes elsewhere, and the run card is drawn again without it. */
    async leave() {
      const first = rows[0];
      if (!first) throw new Error("Raise the run card first");
      core.services.tasks.close(first.task, {
        status: "dropped",
        reason: "cancelled",
        actor: "host",
      });
      // A list brings the run cards in step with the stack, as any view's read of the cards does.
      await core.dispatch("inf:cards:list", []);
      await until(() => !drawn(first.card) && rows.slice(1).every((row) => drawn(row.card)));
      cards.flushBroadcast();
      return { left: question(first.issue) };
    },
    /** The last row's own card is revised in place, and the run card draws its new words. */
    async revise() {
      const last = rows.at(-1);
      if (!last) throw new Error("Raise the run card first");
      cards.emitCrewmateCard(
        last.task,
        ask(last.issue, REVISED),
        "Scripted model",
        undefined,
        undefined,
        false,
      );
      cards.closeOut({ kind: "crewmate", taskId: last.task }, "idle");
      await until(() => (runCard()?.body ?? "").includes(REVISED));
      cards.flushBroadcast();
      return {};
    },
    /**
     * Waits for the run card to go and for each row still open when it went to have its crewmate report, then
     * answers each row's choice as its own card's record kept it, the captain's words its task's lane kept, and the
     * choices its crewmate's input carried.
     */
    async sent() {
      await until(() => !runCard());
      const heard = (task: string) =>
        core.services.tasks
          .timeline(task)
          .filter((event) => event.kind === "steered" && event.actor === "captain")
          .map((event) => event.text);
      // A request carries its words JSON-escaped, so a quoted label reads \"label\" there.
      const input = (issue: number) =>
        bodies()
          .filter((body) => body.includes(`Triage issue #${issue} ${CREW_MARKER}`))
          .flatMap((body) =>
            [...body.matchAll(/the user chose \\"([^"\\]+)\\" \((\w+)\)/g)].map((m) => m[2]),
          )
          .filter((choice, index, all) => all.indexOf(choice) === index);
      const reported = (task: string) => core.services.tasks.get(task)?.outcome === HEARD;
      await until(() => rows.slice(1).every((row) => reported(row.task))).catch(() => {
        throw new Error(
          `The rows' crewmates did not all report: ${JSON.stringify(rows.map((row) => ({ status: core.services.tasks.get(row.task)?.status, events: core.services.tasks.timeline(row.task).map((event) => `${event.kind}: ${String(event.text ?? "").slice(0, 160)}`), heard: heard(row.task), input: input(row.issue) })))}`,
        );
      });
      return {
        rows: await Promise.all(
          rows.map(async (row) => ({
            issue: row.issue,
            chosen: (await core.dispatch("inf:cards:past", [row.card]))?.ending.actionId ?? null,
            heard: heard(row.task),
            input: input(row.issue),
          })),
        ),
      };
    },
  };
  return {
    /** Answers the part's commands - `run-card`, `run-card-picks-<picks>`, `run-card-leave`, `run-card-revise` and
     * `run-card-sent` - and leaves every other command to the next owner. */
    async command(command: string): Promise<unknown> {
      // `run-card-picks-502.keep_503.crew`: each drawn row's issue and the pick the draft holds, crew for none.
      const picks = /^POST run-card-picks-([\w.]+)$/.exec(command)?.[1];
      if (picks)
        return steps.picks(
          Object.fromEntries(
            picks.split("_").map((entry) => {
              const [issue, pick] = entry.split(".");
              return [issue, pick === "crew" ? null : (pick ?? null)];
            }),
          ),
        );
      if (command === "POST run-card") return steps.raise();
      if (command === "POST run-card-leave") return steps.leave();
      if (command === "POST run-card-revise") return steps.revise();
      if (command === "POST run-card-sent") return steps.sent();
      return undefined;
    },
  };
}
