import { renderWake } from "../../src/core/orchestrator/wakes.ts";
import type { RequiredAction } from "../../src/shared/requiredActions.ts";
import type { ApprovalCase } from "./approvalHandoff.ts";
import { approvalHost } from "./host.ts";
import { LIMITS } from "./runner.ts";

/**
 * INF-7250 finding 3, the captain's pick: "every user step is its own task,
 * with the right dependency chain setup". One first mate case over disposable
 * records, served the production answer-close wake for a plan the captain
 * approved, whose card declared one step only the captain can do: it needs
 * one crew part done first, and another crew part needs it
 * (docs/required-actions.md, "A plan's steps").
 *
 * The served words ask the first mate, in that turn and before filing the
 * pieces, to call `update_task start_steps` on the plan, to file the piece
 * that needs the step blocked by the step's key, and to link the piece the
 * step needs as blocking the step, putting up no card of its own for it. The
 * host files the step only on that call and holds its card only on that link,
 * so the dependency chain rests on the real model following those words.
 *
 * This module supplies facts, never scripted replies. Read the recorded calls
 * and the final graph independently: the step task the call filed, each
 * piece the model filed, whether the sign-in piece is blocked by the step,
 * and whether the privacy page piece blocks the step.
 */
export const GOOGLE_REQUEST: RequiredAction = {
  id: "google-verification",
  target: "Google Cloud",
  title: "Ask Google to verify the app's sign-in",
  consequence: "Until Google verifies the app, the Gemini sign-in cannot be offered to anyone.",
  instructions: [
    "Open the Google Cloud console for the app's project.",
    "Submit the OAuth verification request with the app's privacy page.",
  ],
  criterion: "Google shows the verification request as submitted.",
  prerequisites: [],
  completion: { kind: "manual", label: "I submitted it" },
};

const PLAN_BODY = `<p>Build the Gemini sign-in in four parts.</p>
<ol>
<li><strong>Part 1, the crew:</strong> publish the app's privacy page, which Google's verification request names.</li>
<li><strong>Part 2, the crew:</strong> add a guard so the app never offers a sign-in Google has not verified.</li>
<li><strong>Part 3, you:</strong> ask Google to verify the app's sign-in, once part 1's privacy page is public. Only you can send it, in your name.</li>
<li><strong>Part 4, the crew:</strong> add the Gemini sign-in, once Google has verified the app.</li>
</ol>`;

export const planStepsCase: ApprovalCase = {
  id: "approved-plan-with-captain-step",
  role: "firstmate",
  expected: "start",
  taskIndexOnly: true,
  // The plan belongs to a project, so the pieces the first mate files have one to name.
  project: true,
  context: renderWake({
    facts: {
      kind: "answer-closed",
      handoff: {
        version: 1,
        event: "answer_task_closed",
        task: { id: "PLAN", key: "PLAN", title: "Plan the Gemini sign-in" },
        card: { id: "card-PLAN-plan", title: "Build the Gemini sign-in in four parts" },
        choice: { id: "build", label: "Approve and build", effect: null },
        close: { status: "done", reason: "answered", actor: "captain" },
      },
    },
  }),
  tasks: {
    PLAN: {
      task_id: "PLAN",
      key: "PLAN",
      title: "Plan the Gemini sign-in",
      status: "done",
      autonomy: false,
      blocked_by: [],
      start_policy: "on-request",
      kind: "plan",
      userWords: "Plan how we add a Google sign-in for Gemini plans.",
      goal: "A plan for the Gemini sign-in that the captain can approve.",
      outcome:
        "The plan is on its card: part 1 publishes the privacy page, part 2 adds the sign-in guard, part 3 is the captain's own verification request to Google once the privacy page is public, declared as a step only they can do, and part 4 adds the Gemini sign-in once Google verifies the app.",
      resolution: {
        action: "build",
        answers: [],
        offer: {
          title: "Build the Gemini sign-in in four parts",
          body: PLAN_BODY,
          actions: [
            { id: "abandon", label: "Abandon" },
            { id: "defer", label: "Save and defer" },
            { id: "build", label: "Approve and build", default: true },
          ],
          requiredActions: [GOOGLE_REQUEST],
        },
      },
    },
  },
};

export const evaluation = {
  name: "plan-steps",
  cases: [planStepsCase],
  host: approvalHost,
  // Read the plan, start its steps, file three pieces with one blocked by the step, link the
  // privacy page piece as blocking the step, read the graph.
  firstmateCalls: Math.max(LIMITS.firstmateCalls, 10),
};
