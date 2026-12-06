import { describe, expect, it } from "vitest";
import { loadYamlFile, workflowValue } from "./helpers/releaseWorkflows";

// alpha.100's Ubuntu 24.04 host check took 66 minutes to fetch the 1.19 GB
// linux-packages artifact that the cut's other Linux jobs fetched in one or
// two, and nothing limited it, so the alpha waited 41 minutes. Every job that
// fetches the packages through .github/actions/linux-packages now gives a
// fetch a time limit and fetches once more from the start after one that ran
// out or failed.

type Step = {
  id?: string;
  name?: string;
  if?: string;
  uses?: string;
  with?: Record<string, string>;
  "timeout-minutes"?: number;
  "continue-on-error"?: boolean;
};
type Workflow = { jobs: Record<string, { steps?: Step[] }> };

const linuxPackages = loadYamlFile(".github/workflows/linux-packages.yml") as Workflow;
const release = loadYamlFile(".github/workflows/release.yml") as Workflow;

const FETCHERS = [
  { name: "linux-packages.yml's check job", steps: linuxPackages.jobs.check?.steps ?? [] },
  {
    name: "linux-packages.yml's check-arm64 job",
    steps: linuxPackages.jobs["check-arm64"]?.steps ?? [],
  },
  { name: "release.yml's upload job", steps: release.jobs.upload?.steps ?? [] },
  { name: "release.yml's rehearsal publication job", steps: release.jobs.publish?.steps ?? [] },
];

const usesTheAction = (step: Step) =>
  step.uses?.endsWith(".github/actions/linux-packages") === true;

/**
 * Which of the job's fetches run, in order, when each one that runs ends as
 * `outcomes` says, read as GitHub Actions reads their conditions, on a
 * rehearsal where a job fetches only then. A step that fails without
 * continue-on-error stops the job.
 */
function fetchesThatRun(steps: Step[], outcomes: Array<"success" | "failure">): number[] {
  const fetches = steps.filter(usesTheAction);
  const ran: number[] = [];
  const context: Record<string, { outcome: string }> = {};
  let failed = false;
  for (const [index, step] of fetches.entries()) {
    const status = { success: !failed, failure: failed, always: true, cancelled: false };
    const runs =
      step.if === undefined
        ? !failed
        : workflowValue(
            `success() && (${step.if.replace(/^\$\{\{\s*([\s\S]*?)\s*\}\}$/, "$1")})`,
            { steps: context, needs: { resolve: { outputs: { dry_run: "true" } } } },
            status,
          ) === true;
    if (!runs) continue;
    const outcome = outcomes[ran.length] ?? "success";
    ran.push(index);
    if (step.id) context[step.id] = { outcome };
    if (outcome === "failure" && step["continue-on-error"] !== true) failed = true;
  }
  return ran;
}

describe("a fetch of the Linux packages that runs long", () => {
  for (const { name, steps } of FETCHERS) {
    it(`is limited in time in ${name}, each try`, () => {
      const fetches = steps.filter(usesTheAction);
      expect(fetches).toHaveLength(2);
      for (const step of fetches) expect(step["timeout-minutes"]).toBeGreaterThan(0);
      // Both tries fetch the same packages into the same folder.
      expect(fetches[1]?.with).toEqual(fetches[0]?.with);
    });

    it(`is fetched once more in ${name} after the first try ran out or failed`, () => {
      expect(fetchesThatRun(steps, ["failure"])).toEqual([0, 1]);
    });

    it(`is fetched once in ${name} when the first try finishes`, () => {
      expect(fetchesThatRun(steps, ["success"])).toEqual([0]);
    });
  }

  it("fetches nothing in a publishing release's publication job, which reads the published copies", () => {
    const fetches = (release.jobs.publish?.steps ?? []).filter(usesTheAction);
    for (const step of fetches)
      expect(
        workflowValue(String(step.if), {
          steps: { packages: { outcome: "failure" } },
          needs: { resolve: { outputs: { dry_run: "false" } } },
        }),
      ).toBe(false);
  });
});
