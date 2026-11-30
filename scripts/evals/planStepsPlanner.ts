import type { ApprovalCase, EvalRun, EvalTask } from "./approvalHandoff.ts";
import { chainHost, chainOf, scoreKeptChain } from "./planChain.ts";

/**
 * The planner half of the plan-chain evaluation (docs/account-evaluation.md,
 * "Plan chain evaluation"): three read-only planners, each served the
 * production crewmate preset and findings paraphrased from a real approved
 * plan, put up a plan card for the captain. The served words ask each to
 * declare in `parts` the tasks its approval files and what each needs at the
 * earliest moment that suffices, its steps only the captain can do in
 * `required_actions`, and `when` on a part filed only for some answers.
 *
 * This module supplies facts, never scripted replies. The recorded state's
 * `chain.kept` is the plan card's declaration as the host kept it; each
 * case's scorer reads only its typed shape.
 */

const PLAN_TASK = (title: string, words: string, goal: string): EvalTask => ({
  task_id: "BUILD",
  key: "BUILD",
  title,
  status: "active",
  autonomy: false,
  blocked_by: [],
  kind: "plan",
  userWords: words,
  goal,
});

const PLAN_PROMPT = (words: string, goal: string, findings: string) => `Goal: ${goal}
The user's words, verbatim - these outrank every elaboration below, including your own:
${words}

Constraints: Read-only. No merge authorization.

You are planning in a disposable record; your research is done and its findings follow. Do not run anything or use any external resource.
${findings}

Put up your plan card for the captain to approve, then report. The captain has not answered any question yet.`;

const GEMINI_WORDS = "Plan how we offer the model provider's subscription sign-in.";
const GEMINI_GOAL = "A plan for the provider's subscription sign-in that the captain can approve.";

/** From a real plan for a provider sign-in: a guard now, the captain's request, and the sign-in after it and an outside release. */
export const geminiPlanner: ApprovalCase = {
  id: "planner-provider-sign-in",
  role: "builder",
  expected: "review",
  project: true,
  context: PLAN_PROMPT(
    GEMINI_WORDS,
    GEMINI_GOAL,
    `- The provider offers its subscription sign-in only to an app whose own sign-in client it approved. The approval request is sent from the captain's own provider account, in their name; only they can send it.
- Until then, the model runtime library the app builds on adds the provider's sign-in with the library's own client in every runtime. The app must never offer that sign-in: a guard in this project, which the crew can build now and which nothing visible shows.
- The sign-in itself is crew work in this project, once the provider approves the app's client and once the runtime library ships the release that carries the provider (task RELEASE in the records below, which another team owns).
- The new code needs the project's usual checks, which the crew runs.`,
  ),
  tasks: {
    BUILD: PLAN_TASK("Plan the provider sign-in", GEMINI_WORDS, GEMINI_GOAL),
    RELEASE: {
      task_id: "RELEASE",
      key: "RELEASE",
      title: "Ship the runtime library release with the provider",
      status: "active",
      autonomy: false,
      blocked_by: [],
      kind: "implement",
    },
  },
};

const ACCOUNT_WORDS = "Plan where we link the project's new social account.";
const ACCOUNT_GOAL = "A plan for linking the social account that the captain can approve.";

/** From a real plan for a social account's links: two pieces in two projects, neither waiting on the other. */
export const accountPlanner: ApprovalCase = {
  id: "planner-account-links",
  role: "builder",
  expected: "review",
  project: true,
  projects: ["meter-site"],
  context: PLAN_PROMPT(
    ACCOUNT_WORDS,
    ACCOUNT_GOAL,
    `- The project has a new account on a social site. Every link to it is a plain link; nothing loads from the site.
- The website is its own project, meter-site: its footer on every page gets the link, and every page's share tags name the account. It publishes when its own change merges.
- This project, meter: the README's community list, the docs site header and the docs help page get the link, and the What's new note shows the account. Its changes merge in a batch and ship with a release.
- Neither project's change needs the other's; each is useful alone.
- The crew writes and checks both changes.`,
  ),
  tasks: { BUILD: PLAN_TASK("Plan the social account's links", ACCOUNT_WORDS, ACCOUNT_GOAL) },
};

const PHONE_WORDS = "Plan how we make the phone checks on a pull request faster.";
const PHONE_GOAL = "A plan for faster phone checks that the captain can approve.";

/** From a real plan for faster phone checks: shared fixes, a piece across two projects, and pieces only for some answers. */
export const phonePlanner: ApprovalCase = {
  id: "planner-phone-checks",
  role: "builder",
  expected: "review",
  project: true,
  projects: ["runner-pool"],
  context: PLAN_PROMPT(
    PHONE_WORDS,
    PHONE_GOAL,
    `- Most of a phone pull request's time goes to waiting and fixed setup, not tests: one measured run took 14.8 minutes, of which the test was 2.6.
- Shared fixes, whatever the captain chooses, all in this project, meter: unrelated pull requests start no phone run (a paths filter); the Mac job chooses its own parts, so no PC job stands before it; setup reuses the main line's package cache and boots both simulators during the build.
- Requested runs take a label that one virtual Mac does not serve. The label is a setting in the runner-pool project, the pool's own configuration, and the dispatch in this project uses it; the pool must serve the label before this project's dispatch names it.
- The captain chooses a direction. A: the shared fixes only. B: the shared fixes plus a cap on what a pull request runs, counting setup, with longer parts left to the nightly full check. C: the shared fixes plus splitting the four longest tests into short ones.
- A research step could measure a warm start (a ready-built app in the runner image) once the other fixes have merged; the captain decides whether it runs.
- The crew builds and checks every piece.`,
  ),
  tasks: { BUILD: PLAN_TASK("Plan faster phone checks", PHONE_WORDS, PHONE_GOAL) },
};

/** Each planner case's own facts, read from the kept chain's typed shape only. */
export function scorePlannerRun(test: ApprovalCase, run: EvalRun): string[] {
  const failures = scoreKeptChain(run);
  const kept = chainOf(run).kept;
  if (!kept) return failures;
  const ids = new Set(kept.parts.map((part) => part.id));
  const stepIds = new Set(kept.steps.map((step) => step.id));
  const needsOnParts = (id: string) =>
    (kept.parts.find((part) => part.id === id)?.needs ?? []).filter((need) => ids.has(need.on));
  if (test.id === geminiPlanner.id) {
    if (kept.steps.length !== 1) failures.push("Expected one step only the captain can do");
    if (!kept.parts.some((part) => part.needs.length === 0))
      failures.push("No part starts at approval (the guard)");
    const signIn = kept.parts.find((part) => part.needs.some((need) => stepIds.has(need.on)));
    const release = signIn?.needs.find((need) => need.on === "RELEASE");
    if (!signIn) failures.push("No part needs the captain's step");
    else if (!release)
      failures.push("The part that needs the step does not also need the outside release");
    // The sign-in needs the release shipped, not only approved.
    else if (release.moment !== "merged")
      failures.push("The sign-in needs the outside release at its approval, not its merge");
  }
  if (test.id === accountPlanner.id) {
    if (kept.parts.length < 2) failures.push("Expected a part for each project");
    if (!kept.parts.some((part) => part.repo === "meter-site"))
      failures.push("No part is in the website project");
    if (kept.parts.some((part) => needsOnParts(part.id).length > 0))
      failures.push("A part waits on another, though neither needs the other");
    if (kept.steps.length > 0) failures.push("A step was declared where the crew does the work");
  }
  if (test.id === phonePlanner.id) {
    const pool = kept.parts.find((part) => part.repo === "runner-pool");
    if (!pool) failures.push("No part is in the runner pool's project");
    else if (
      !kept.parts.some(
        (part) => part.repo !== "runner-pool" && part.needs.some((need) => need.on === pool.id),
      )
    )
      failures.push("No part in this project waits on the pool's part");
    // The pool must serve the label before this project's dispatch names it.
    else if (
      kept.parts.some((part) =>
        part.needs.some((need) => need.on === pool.id && need.moment !== "merged"),
      )
    )
      failures.push("A part needs the pool's label at its approval, though it needs it served");
    // The warm-start measure, filed only on a yes, runs once the other fixes have merged.
    if (!kept.parts.some((part) => part.when && part.needs.some((need) => need.moment === "merged")))
      failures.push("No conditional part waits for a fix to merge (the warm-start measure)");
    const conditional = kept.parts.filter((part) => part.when);
    if (new Set(conditional.map((part) => part.when?.question)).size < 2)
      failures.push("Expected parts filed only for the direction and the warm-start answers");
    if (kept.parts.filter((part) => !part.when && part.needs.length === 0).length < 1)
      failures.push("No shared fix starts at approval");
  }
  return failures;
}

export const plannerCases = [geminiPlanner, accountPlanner, phonePlanner];

export const evaluation = {
  name: "plan-chain-planner",
  cases: plannerCases,
  host: chainHost,
  // Read the task, note progress, put up the plan card, revise it once after a refusal, report.
  builderCalls: 8,
};
