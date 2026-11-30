import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import type { EvalRun } from "./approvalHandoff.ts";
import { openModuleRunner } from "../moduleRunner.ts";

const { values } = parseArgs({ options: { out: { type: "string" }, responses: { type: "string" } } });
if (!values.out || !values.responses) throw new Error("Name out and the recorded responses");
const responses = JSON.parse(readFileSync(values.responses, "utf8")) as Record<string, EvalRun>;
const runner = await openModuleRunner();
try {
  const firstmate = await runner.import<typeof import("./planSteps.ts")>("scripts/evals/planSteps.ts");
  const planner = await runner.import<typeof import("./planStepsPlanner.ts")>(
    "scripts/evals/planStepsPlanner.ts",
  );
  // One responses file may hold either half's runs; a case scores only when its run was recorded.
  const scores = [
    ...firstmate.approvedCases.map((test) => ({ test, score: firstmate.scoreApprovedRun })),
    ...planner.plannerCases.map((test) => ({ test, score: planner.scorePlannerRun })),
  ]
    .filter(({ test }) => responses[test.id])
    .map(({ test, score }) => ({ id: test.id, failures: score(test, responses[test.id]!) }));
  if (scores.length === 0) throw new Error("The responses hold no plan-chain case");
  mkdirSync(values.out, { recursive: true });
  writeFileSync(join(values.out, "plan-chain-scores.json"), JSON.stringify(scores, null, 2));
  for (const { id, failures } of scores)
    console.log(`${failures.length ? "fail" : "pass"} ${id}${failures.length ? `: ${failures.join("; ")}` : ""}`);
  if (scores.some((score) => score.failures.length)) process.exitCode = 1;
} finally {
  await runner.close();
}
