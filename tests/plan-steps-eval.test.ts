import { describe, expect, it } from "vitest";
import { evaluation, GOOGLE_REQUEST, planStepsCase } from "../scripts/evals/planSteps";
import { evaluation as planner, plannerCase } from "../scripts/evals/planStepsPlanner";
import { startPlanSteps } from "../src/core/tasks/planSteps";
import { scratchDir } from "./helpers/scratchDirs";

// INF-7250 finding 3 (the captain's pick: every step only they can do is its own task,
// with the right dependency chain): the live evaluation serves the first mate a plan whose
// approved card kept a step only the captain can do, so the start_steps call it is told
// to make has a step to file. This proves the disposable fixture, never a model's choice.
// Real git for the disposable project the plan belongs to (docs/test-cohorts.md, "Budgets").
describe("the plan-steps evaluation's fixture", { timeout: 5_000 }, () => {
  it("keeps the approved plan's step for the captain where start_steps files it", async () => {
    const model = { provider: "openai-codex", id: "fixture" };
    const host = await evaluation.host(planStepsCase, scratchDir("eval-plan-steps-"), model, []);
    try {
      const plan = host.ids.PLAN ?? "";
      expect(host.tasks.get(plan)).toMatchObject({ status: "done", closedReason: "answered" });
      const started = startPlanSteps(host.tasks, plan);
      expect("steps" in started && started.steps.map((step) => step.title)).toEqual([
        GOOGLE_REQUEST.title,
      ]);
      // A plan's pieces are filed in the plan's own project, naming the card the approval's
      // wake carries as their origin, as a turn that read that wake may; an origin naming
      // the plan task instead stays refused, as production refuses it.
      const createTask = host.spec.tools.find((tool) => tool.name === "create_task");
      if (!createTask || !("steps" in started)) throw new Error("no create_task or no step");
      const piece = (origin: string) =>
        createTask.run({
          title: "Add the Gemini sign-in",
          goal: "Offer the Gemini sign-in once Google has verified the app.",
          repo_id: host.ids.PROJECT,
          blocked_by: [started.steps[0]!.key],
          basis: plan,
          origin,
        } as never);
      await expect(piece("PLAN")).rejects.toThrow("origin must name");
      await piece("card-PLAN-plan");
      const filed = host.tasks.list().filter((row) => row.title === "Add the Gemini sign-in");
      expect(filed).toHaveLength(1);
      expect(host.tasks.get(plan)?.repoId).toEqual(expect.any(String));
      expect(filed[0]?.repoId).toBe(host.tasks.get(plan)?.repoId);
      expect(host.tasks.graph.blockers(filed[0]?.id ?? "").map((row) => row.id)).toEqual([
        started.steps[0]!.id,
      ]);
    } finally {
      await host.close();
    }
  });
});

// The planner half: the plan card a real planner puts up is the one whose steps start_steps
// would file, so the run's keptSteps reads that card's required_actions as the host kept them.
describe("the plan-steps planner evaluation's fixture", () => {
  it("seats a read-only planner whose plan card's steps the host keeps for start_steps", async () => {
    const model = { provider: "openai-codex", id: "fixture" };
    const host = await planner.host(plannerCase, scratchDir("eval-plan-planner-"), model, []);
    try {
      const emitCard = host.spec.tools.find((tool) => tool.name === "emit_card");
      if (!emitCard) throw new Error("the planner has no emit_card");
      await emitCard.run({
        id: "gemini-plan",
        title: "Build the Gemini sign-in in three parts",
        body: "<p>Part 2 is your request to Google.</p>",
        actions: [
          { id: "defer", label: "Save and defer" },
          { id: "build", label: "Approve and build", default: true },
        ],
        required_actions: [GOOGLE_REQUEST],
      } as never);
      const state = host.state();
      expect(state.keptSteps).toEqual([GOOGLE_REQUEST]);
      expect(state.planCard?.title).toBe("Build the Gemini sign-in in three parts");
    } finally {
      await host.close();
    }
  });
});
