/**
 * A plan's steps for the captain (INF-7250 finding 3, which the captain chose
 * to start: "i assume this just means every user step is its own task, with
 * the right dependency chain setup?"; docs/required-actions.md, "A plan's
 * steps"). The plan card declares each step only the captain can do; the
 * plan keeps it and starts nothing, whatever the captain chose, and the first
 * mate's start_steps makes each its own task with its own card, once.
 */
import type { RequiredAction } from "@shared/requiredActions";
import { describe, expect, it } from "vitest";
import {
  fakeCrewmate,
  fakeCrewTimersEachTest,
  intentOf,
  setup,
  tick,
} from "../../../tests/helpers/crewHarness";
import { firstmateSeat } from "../../../tests/helpers/firstmateTools";
import { EMIT_CARD_TOOL } from "../pi/cardTool";
import type { BoundTool } from "../session/tools";
import { bindTool } from "../session/tools";
import { seedTask } from "../tasks/seedTask";
import type { CrewmateSpec } from "./crewSession";

fakeCrewTimersEachTest();

/** INF-7139's part 2, the captain's own request to Google, as its plan would declare it. */
const GOOGLE_REQUEST: RequiredAction = {
  id: "google-request",
  target: "Google Cloud",
  title: "Ask Google to verify the app's sign-in",
  consequence: "Until Google answers, the Gemini sign-in cannot start.",
  instructions: ["Open the Google Cloud console.", "Submit the verification request."],
  criterion: "Google shows the request as submitted.",
  prerequisites: [],
  completion: { kind: "manual", label: "I submitted it" },
};

/** A read-only planner whose plan card is up. */
async function plannerWithPlanCard() {
  const crewmate = fakeCrewmate();
  const h = setup(crewmate, {
    classifier: {
      classify: async () =>
        ({ kind: "research", source: "classifier:test", version: "kc1" }) as const,
    },
  });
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
  await planCard({ required_actions: [GOOGLE_REQUEST] });
  crewmate.emit({ type: "turn_end", taskId });
  crewmate.finishPrompt();
  await tick();
  const plan = h.cardStore.listOpen().find((card) => card.taskId === taskId);
  if (!plan) throw new Error("the plan card is not up");
  const steps = () => h.tasks.list().filter((row) => row.delivery?.captainAction);
  return { ...h, taskId, plan, steps, planCard };
}

describe("a plan's steps for the captain", () => {
  const endFirstmateTurn = (h: Awaited<ReturnType<typeof plannerWithPlanCard>>) =>
    h.supervisor.cards.closeOut({ kind: "firstmate" }, "turn-end");

  it("are kept on the plan and start nothing until the first mate starts them, then each is its own task with its own card, once", async () => {
    const h = await plannerWithPlanCard();
    expect(h.tasks.get(h.taskId)?.delivery?.requiredActionOffer?.actions).toEqual([GOOGLE_REQUEST]);
    expect(h.steps()).toEqual([]);

    // The captain's choice closes the plan; the host never reads it as approval.
    h.supervisor.cardActions.act(h.plan.id, "build");
    await tick();
    await h.supervisor.watch.sweepGates(Date.now());
    expect(h.tasks.get(h.taskId)).toMatchObject({ status: "done", closedReason: "answered" });
    expect(h.steps()).toEqual([]);

    const started = h.supervisor.startPlanSteps(h.taskId);
    if (!("steps" in started)) throw new Error(started.refused);
    expect(started.steps.map((step) => step.title)).toEqual([GOOGLE_REQUEST.title]);
    const [step] = started.steps;
    expect(step).toMatchObject({ kind: "operation", status: "open" });
    endFirstmateTurn(h);
    const card = h.cardStore.listOpen().find((shown) => shown.taskId === step?.id);
    expect(card?.title).toBe(GOOGLE_REQUEST.title);

    // A second call answers the same step and files nothing new.
    const again = h.supervisor.startPlanSteps(h.taskId);
    expect("steps" in again && again.steps.map((row) => row.id)).toEqual([step?.id]);
    expect(h.steps()).toHaveLength(1);
  });

  // A plan's step has no prerequisites before any of the plan's tasks exist.
  it("are kept with no prerequisites when the plan card leaves them out", async () => {
    const h = await plannerWithPlanCard();
    const { prerequisites: _none, ...declared } = GOOGLE_REQUEST;
    await h.planCard({ required_actions: [declared] });
    await tick();
    expect(h.tasks.get(h.taskId)?.delivery?.requiredActionOffer?.actions).toEqual([
      { ...declared, prerequisites: [] },
    ]);
  });

  // Only what the approved card showed is started.
  it("are taken back when the plan card is revised to declare none", async () => {
    const h = await plannerWithPlanCard();
    await h.planCard({
      body: "<p>Part 1 adds the guard. Part 2 adds the sign-in; the crew asks Google itself.</p>",
    });
    await tick();
    expect(h.cardStore.listOpen().find((card) => card.taskId === h.taskId)?.id).toBe(h.plan.id);
    expect(h.tasks.get(h.taskId)?.delivery?.requiredActionOffer).toBeUndefined();
    h.supervisor.cardActions.act(h.plan.id, "build");
    await tick();
    expect(h.supervisor.startPlanSteps(h.taskId)).toEqual({ refused: "no-steps" });
    expect(h.steps()).toEqual([]);
  });

  it("name on the step's card the part filed after it went up to wait on it", async () => {
    const h = await plannerWithPlanCard();
    h.supervisor.cardActions.act(h.plan.id, "build");
    await tick();
    const started = h.supervisor.startPlanSteps(h.taskId);
    const step = "steps" in started ? started.steps[0] : undefined;
    if (!step) throw new Error("the plan's step filed no task");
    endFirstmateTurn(h);
    const before = h.cardStore.listOpen().find((shown) => shown.taskId === step.id);
    expect(before?.body).not.toContain("waits on this step");

    const part = seedTask(h.tasks, {
      id: "part-3",
      title: "Add the Gemini sign-in",
      status: "queued",
      startPolicy: "when-ready",
    });
    h.tasks.graph.link(step.id, part.id, "blocks", "firstmate");
    await h.supervisor.watch.sweepGates(Date.now());
    const after = h.cardStore.listOpen().find((shown) => shown.taskId === step.id);
    expect(after?.id).toBe(before?.id);
    expect(after?.body).toContain("Add the Gemini sign-in waits on this step.");
    expect(h.tasks.get(part.id)?.status).toBe("open");
  });

  // The captain's answer to the review: a step's card is held until the crew finishes the
  // work it needs, so planned work starts at the right moment, never before it can be done.
  it("hold a step's card until the first mate's turn ends and the part it needs is done", async () => {
    const h = await plannerWithPlanCard();
    h.supervisor.cardActions.act(h.plan.id, "build");
    await tick();
    const started = h.supervisor.startPlanSteps(h.taskId);
    const step = "steps" in started ? started.steps[0] : undefined;
    if (!step) throw new Error("the plan's step filed no task");
    const stepCard = () => h.cardStore.listOpen().find((shown) => shown.taskId === step.id);
    await h.supervisor.watch.sweepGates(Date.now());
    expect(stepCard()).toBeUndefined();

    const page = seedTask(h.tasks, {
      id: "privacy-page",
      title: "Publish the privacy page",
      status: "queued",
    });
    h.tasks.graph.link(page.id, step.id, "blocks", "firstmate");
    endFirstmateTurn(h);
    await h.supervisor.watch.sweepGates(Date.now());
    expect(stepCard()).toBeUndefined();

    h.tasks.close(page.id, { status: "done", reason: "merged", actor: "host" });
    await h.supervisor.watch.sweepGates(Date.now());
    expect(stepCard()?.title).toBe(GOOGLE_REQUEST.title);
  });

  // The same answer: a step already shown when a later turn links work it needs comes down.
  it("take down a shown step's card for work linked later, through a second start_steps", async () => {
    const h = await plannerWithPlanCard();
    h.supervisor.cardActions.act(h.plan.id, "build");
    await tick();
    const started = h.supervisor.startPlanSteps(h.taskId);
    const step = "steps" in started ? started.steps[0] : undefined;
    if (!step) throw new Error("the plan's step filed no task");
    endFirstmateTurn(h);
    const stepCard = () => h.cardStore.listOpen().find((shown) => shown.taskId === step.id);
    expect(stepCard()?.title).toBe(GOOGLE_REQUEST.title);

    const page = seedTask(h.tasks, {
      id: "privacy-page",
      title: "Publish the privacy page",
      status: "queued",
    });
    h.tasks.graph.link(page.id, step.id, "blocks", "firstmate");
    await h.supervisor.watch.sweepGates(Date.now());
    expect(stepCard()).toBeUndefined();

    h.supervisor.startPlanSteps(h.taskId);
    // A step activated again with changed words keeps the link the first mate made.
    h.tasks.delivery.declareRequiredActions(
      h.taskId,
      {
        cardId: h.plan.id,
        offerId: "offer-reworded",
        actions: [{ ...GOOGLE_REQUEST, consequence: "Google answers within a week." }],
      },
      true,
    );
    endFirstmateTurn(h);
    await h.supervisor.watch.sweepGates(Date.now());
    expect(h.tasks.graph.blockers(step.id).map((row) => row.id)).toEqual([page.id]);
    expect(stepCard()).toBeUndefined();

    h.tasks.close(page.id, { status: "done", reason: "merged", actor: "host" });
    await h.supervisor.watch.sweepGates(Date.now());
    expect(stepCard()?.title).toBe(GOOGLE_REQUEST.title);
  });
});

describe("the first mate's update_task start_steps", () => {
  function toolOf(tools: BoundTool[], name: string): BoundTool {
    const tool = tools.find((candidate) => candidate.name === name);
    if (!tool) throw new Error(`the first mate has no ${name}`);
    return tool;
  }

  it("answers each step's key on a plan and refuses a task whose card declared none", async () => {
    const { tools, tasks } = await firstmateSeat();
    seedTask(tasks, {
      id: "gemini-plan",
      title: "Plan the Gemini sign-in",
      status: "completed",
      shape: { kind: "research", deliverable: "answer" },
    });
    tasks.delivery.declareRequiredActions("gemini-plan", {
      cardId: "card-gemini-plan",
      offerId: "offer-plan",
      actions: [GOOGLE_REQUEST],
    });
    seedTask(tasks, {
      id: "guard",
      title: "Add the sign-in guard",
      status: "completed",
      shape: { kind: "implement", deliverable: "change" },
    });
    const updateTask = toolOf(tools, "update_task");

    const { text } = await updateTask.run({ task: "gemini-plan", start_steps: true } as never);
    const step = tasks.list().find((row) => row.delivery?.captainAction);
    expect(text).toContain(`${step?.key}: ${GOOGLE_REQUEST.title} (waiting on the captain)`);

    // The first mate links the part a step needs as blocking the step itself.
    await updateTask.run({ task: step?.key, blocked_by: ["guard"] } as never);
    expect(tasks.graph.blockers(step?.id ?? "").map((row) => row.id)).toEqual(["guard"]);

    const refused = await updateTask.run({ task: "guard", start_steps: true } as never);
    expect(refused.text).toContain("declared no steps for the captain on a plan card");
    expect(tasks.list().filter((row) => row.delivery?.captainAction)).toHaveLength(1);
  });
});
