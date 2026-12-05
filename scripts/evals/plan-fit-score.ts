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
  const fit = await runner.import<typeof import("./planFit.ts")>(
    "scripts/evals/planFit.ts",
  );
  const scores = fit.scoreFitResponses(responses);
  mkdirSync(values.out, { recursive: true });
  writeFileSync(join(values.out, "plan-fit-scores.json"), JSON.stringify(scores, null, 2));
  for (const { id, failures } of scores)
    // Host facts only: whether the card keeps or asks about the earlier choice, and leads with a met ask, is read in the recorded card.
    console.log(
      `${failures.length ? "fail" : "host facts pass"} ${id}${failures.length ? `: ${failures.join("; ")}` : "; read its recorded card"}`,
    );
  if (scores.some((score) => score.failures.length)) process.exitCode = 1;
} finally {
  await runner.close();
}
