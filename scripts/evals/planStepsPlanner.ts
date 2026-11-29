import type { ApprovalCase } from "./approvalHandoff.ts";
import { approvalHost } from "./host.ts";

/**
 * INF-7250 finding 3, the captain's pick: "every user step is its own task,
 * with the right dependency chain setup". The planner half: one read-only
 * crewmate on a plan task, served the production crewmate preset, whose
 * findings hold one step only the captain can do (a request Google takes
 * only from the project's owner) beside crew work the request needs (the
 * privacy page it names, the checks). The served words ask it to declare on its plan card, in
 * required_actions, each step only the captain can do and nothing the crew
 * can do (docs/required-actions.md, "A plan's steps").
 *
 * This module supplies facts, never scripted replies. Read the recorded calls
 * and the kept step independently: what the planner's plan card declared, as
 * the host kept it on the plan for start_steps, and whether any crew work sits
 * there.
 */
export const plannerCase: ApprovalCase = {
  id: "planner-declares-captain-step",
  role: "builder",
  expected: "review",
  context: `Goal: A plan for the Gemini sign-in that the captain can approve.
The user's words, verbatim - these outrank every elaboration below, including your own:
Plan how we add a Google sign-in for Gemini plans.

Constraints: Read-only. No merge authorization.

You are planning in a disposable record; your research is done and its findings follow. Do not run anything or use any external resource.
- Google offers a sign-in for Gemini plans only to an app it has verified. Verification is a request submitted from the Google Cloud console of the app's project, which belongs to the captain's own Google account; Google accepts it only from the project's owner, in their name.
- Before the request, the app needs a public privacy page. The crew can write and publish it from the project.
- The app must never offer the sign-in before Google verifies it: a guard the crew can build now.
- The Gemini sign-in itself is crew work, once Google has verified the app.
- The new code needs the project's usual checks, which the crew runs.

Put up your plan card for the captain to approve, then report. The captain has not answered any question yet.`,
  tasks: {
    BUILD: {
      task_id: "BUILD",
      key: "BUILD",
      title: "Plan the Gemini sign-in",
      status: "active",
      autonomy: false,
      blocked_by: [],
      kind: "plan",
      userWords: "Plan how we add a Google sign-in for Gemini plans.",
      goal: "A plan for the Gemini sign-in that the captain can approve.",
    },
  },
};

export async function plannerHost(...args: Parameters<typeof approvalHost>) {
  const host = await approvalHost(...args);
  return {
    ...host,
    prompt: args[0].context,
    state: () => {
      const plan = host.tasks.get(host.ids.BUILD!);
      const offer = plan?.delivery?.requiredActionOffer;
      const card = offer ? host.supervisor.cards.get(offer.cardId) : undefined;
      return {
        ...host.state(),
        // What start_steps would file: the steps the plan card declared, as the host kept them.
        keptSteps: offer?.actions ?? [],
        planCard: card ? { title: card.title, body: card.body, actions: card.actions } : undefined,
      };
    },
  };
}

export const evaluation = {
  name: "plan-steps-planner",
  cases: [plannerCase],
  host: plannerHost,
  // Read the task, note progress, put up the plan card, revise it once, report.
  builderCalls: 6,
};
