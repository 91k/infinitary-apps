/**
 * A read-only planner with its plan card up, through the real emit_card
 * path, shared by the plan-chain tests beside the orchestrator.
 */
import type { RequiredAction } from "@shared/requiredActions";
import type { CrewmateSpec } from "../../src/core/orchestrator/crewSession";
import { EMIT_CARD_TOOL } from "../../src/core/pi/cardTool";
import { bindTool } from "../../src/core/session/tools";
import { fakeCrewmate, intentOf, setup, tick } from "./crewHarness";

/** INF-7139's part 2, the captain's own request to Google, as its plan would declare it. */
export const GOOGLE_REQUEST = {
  id: "google-request",
  target: "Google Cloud",
  title: "Ask Google to verify the app's sign-in",
  consequence: "Until Google answers, the Gemini sign-in cannot start.",
  whyOnlyYou: "The provider requires the account owner to make the verification request.",
  instructions: ["Open the Google Cloud console.", "Submit the verification request."],
  criterion: "Google shows the request as submitted.",
  prerequisites: [],
  completion: { kind: "manual", label: "I submitted it" },
} satisfies RequiredAction;

/** A read-only planner whose plan card is up, declaring what `first` names. */
export async function plannerWithPlanCard(
  first: Record<string, unknown> = { required_actions: [GOOGLE_REQUEST] },
  /** What the home sets up before the plan card goes up, such as Automation; it may name what the card declares. */
  prepare?: (h: ReturnType<typeof setup>) => Record<string, unknown> | undefined,
) {
  const crewmate = fakeCrewmate();
  const h = setup(crewmate, {
    classifier: {
      classify: async () =>
        ({ kind: "research", source: "classifier:test", version: "kc1" }) as const,
    },
  });
  const declared = prepare?.(h) ?? first;
  const { taskId } = await h.supervisor.intake.commission({
    title: "Plan the Gemini sign-in",
    intent: {
      ...intentOf("plan a Google sign-in for Gemini plans"),
      constraints: [{ kind: "read-only" }],
    },
  });
  await tick();
  const emitCard = bindTool(EMIT_CARD_TOOL, h.specs.at(-1) as CrewmateSpec);
  const planCard = (fields: Record<string, unknown>) =>
    emitCard.run({
      id: "gemini-plan",
      title: "Build the Gemini sign-in in three parts",
      body: "<p>Part 1 adds the guard. Part 2 is your request to Google. Part 3 adds the sign-in once Google answers.</p>",
      actions: [
        { id: "abandon", label: "Abandon" },
        { id: "defer", label: "Save and defer" },
        { id: "build", label: "Approve and build", default: true },
      ],
      ...fields,
    } as never);
  await planCard(declared);
  crewmate.emit({ type: "turn_end", taskId });
  crewmate.finishPrompt();
  await tick();
  const plan = h.cardStore.listOpen().find((card) => card.taskId === taskId);
  if (!plan) throw new Error("the plan card is not up");
  const steps = () => h.tasks.list().filter((row) => row.delivery?.captainAction);
  return { ...h, crewmate, taskId, plan, steps, planCard };
}
