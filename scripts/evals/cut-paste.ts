import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import type { EvalRun } from "./approvalHandoff.ts";
import { openModuleRunner } from "../moduleRunner.ts";

/**
 * Scores a recorded cut-paste run (docs/account-evaluation.md, "Cut paste")
 * and writes each case's cards beside it for the independent reviewer.
 */
const { values } = parseArgs({
  options: { out: { type: "string" }, responses: { type: "string" } },
});
if (!values.out || !values.responses) throw new Error("Name out and the recorded responses");
const responses = JSON.parse(readFileSync(values.responses, "utf8")) as Record<string, EvalRun>;
const runner = await openModuleRunner();
try {
  const { cutPasteCases, scoreCutPasteTrace } = await runner.import<
    typeof import("./cutPaste.ts")
  >("scripts/evals/cutPaste.ts");
  const scores = cutPasteCases.map((test) => {
    const run = responses[test.id];
    return {
      id: test.id,
      needs: test.needs,
      failures: run ? scoreCutPasteTrace(test, run) : ["Missing recorded response"],
      calls: run?.calls.map((call) => ({ name: call.name, args: call.args })) ?? [],
    };
  });
  mkdirSync(values.out, { recursive: true });
  writeFileSync(join(values.out, "cut-paste-scores.json"), JSON.stringify(scores, null, 2));
  if (scores.some((score) => score.failures.length)) process.exitCode = 1;
} finally {
  await runner.close();
}
