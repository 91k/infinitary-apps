import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";
import { legFacts, PURPOSES, verdict } from "../scripts/mac-placement-probe.mjs";
import { NEVER_PLACED } from "../scripts/unplaced-jobs.mjs";
import { githubScript, loadYamlFile, root, workflowValue } from "./helpers/releaseWorkflows";

// The Mac placement probe asks GitHub for a hosted Mac outside any batch and
// records what the run's later jobs see when GitHub never places a leg
// (docs/testing.md, "A probe of a job GitHub never placed"). These tests
// replay a probe run in which GitHub never placed the leg in the called
// workflow, and stand in batch #91's Mac group 4/4, which GitHub cancelled
// without a runner, for the paths that run did not take.

type Job = {
  id: number;
  run_id: number;
  run_attempt: number;
  name: string;
  status: string;
  conclusion: string | null;
  runner_id: number | null;
  runner_name: string | null;
  steps: unknown[];
};
type CheckRun = {
  name: string;
  status: string;
  conclusion: string | null;
  check_suite: { id: number };
};
/** One attempt as GitHub recorded it: the run, its jobs, the annotations on its bare jobs and the checks at its version. */
type Recording = {
  run: { id: number; head_sha: string; check_suite_id: number };
  jobs: Job[];
  annotations: Record<string, string[]>;
  checkRuns: CheckRun[];
};

// Probe run 46719780632's only attempt: GitHub placed the leg in this
// workflow, never placed the leg in the called workflow after 29 minutes,
// and placed the retry (each placed job's steps cut to its first).
const probeRun = JSON.parse(
  readFileSync(
    new URL("./fixtures/mac-placement-probe/run-46719780632.json", import.meta.url),
    "utf8",
  ),
) as Recording;
const REFUSED_LEG = 142901711626;

const batch91 = JSON.parse(
  readFileSync(new URL("./fixtures/unplaced-jobs/batch-pull-91.json", import.meta.url), "utf8"),
) as { jobs: Job[]; annotations: Record<string, string[]> };
const UNPLACED_91 = 139100151348;
const refused = batch91.jobs.find((job) => job.id === UNPLACED_91) as Job;
const refusedWords = batch91.annotations[String(UNPLACED_91)] ?? [];
const placed = batch91.jobs.find((job) => (job.runner_id ?? 0) > 0) as Job;

const project = { owner: "infinitary-labs", repo: "infinitary-apps" };
const RUN = 46700000001;
const SHA = "5".repeat(40);
const SUITE = 70001;
const lead = "Branch push · ";

/** A probe job's name as GitHub lists it, a called workflow's job under its caller's. */
const nameOf = (key: keyof typeof PURPOSES) =>
  key === "called"
    ? `${lead}Mac placement probe (called workflow) / ${lead}${PURPOSES.called}`
    : `${lead}${PURPOSES[key]}`;

// GitHub lists a job that skipped under its name's unrendered expression.
const unrendered = `${String(probeRun.jobs.find((each) => each.conclusion === "skipped")?.name).split(" · ")[0]} · `;

/** A probe job GitHub placed and ran to `conclusion`, or one it never placed, as batch #91's record. */
function job(
  key: keyof typeof PURPOSES,
  id: number,
  ended: "success" | "failure" | "skipped" | "refused",
): Job {
  const base = ended === "refused" ? refused : placed;
  return {
    ...base,
    id,
    run_id: RUN,
    run_attempt: 1,
    name: ended === "skipped" ? `${unrendered}${PURPOSES[key]}` : nameOf(key),
    conclusion: ended === "refused" ? "cancelled" : ended,
    ...(ended === "skipped" ? { runner_id: 0, runner_name: "", steps: [] } : {}),
  };
}

/** An attempt of a probe run made from `jobs`, each job cancelled with no step carrying batch #91's refusal. */
const attempt = (jobs: Job[], checkRuns: CheckRun[] = []): Recording => ({
  run: { id: RUN, head_sha: SHA, check_suite_id: SUITE },
  jobs,
  annotations: Object.fromEntries(
    jobs
      .filter((each) => each.conclusion === "cancelled" && each.steps.length === 0)
      .map((each) => [String(each.id), refusedWords]),
  ),
  checkRuns,
});

/** GitHub's API in memory: one attempt's jobs, their annotations, the run and its version's check runs. */
function gitHub(given: Recording) {
  const annotationsRead: number[] = [];
  const github = {
    rest: {
      actions: {
        listJobsForWorkflowRunAttempt: async ({
          run_id,
          attempt_number,
        }: {
          run_id: number;
          attempt_number: number;
        }) => ({
          data: given.jobs.filter(
            (each) => each.run_id === run_id && each.run_attempt === attempt_number,
          ),
        }),
        getWorkflowRun: async ({ run_id }: { run_id: number }) => ({
          data: run_id === given.run.id ? given.run : undefined,
        }),
      },
      checks: {
        listAnnotations: async ({ check_run_id }: { check_run_id: number }) => {
          annotationsRead.push(check_run_id);
          return {
            data: (given.annotations[String(check_run_id)] ?? []).map((message) => ({
              message,
            })),
          };
        },
        listForRef: async ({ ref }: { ref: string }) => ({
          data: ref === given.run.head_sha ? given.checkRuns : [],
        }),
      },
    },
    paginate: async <T>(list: (params: T) => Promise<{ data: unknown[] }>, params: T) =>
      (await list(params)).data,
  };
  return { github, annotationsRead, runId: given.run.id };
}

function core() {
  const outputs = new Map<string, string>();
  const failed: string[] = [];
  const summary: string[] = [];
  return {
    outputs,
    failed,
    summary: {
      text: summary,
      addRaw(text: string) {
        summary.push(text);
        return this;
      },
      write: async () => undefined,
    },
    setOutput: (name: string, value: string) => outputs.set(name, value),
    setFailed: (why: string) => failed.push(why),
    info: () => undefined,
  };
}

type Step = {
  id?: string;
  uses?: string;
  with?: Record<string, unknown>;
  env?: Record<string, string>;
};
type WorkflowJob = {
  if?: string;
  needs?: string[] | string;
  "runs-on"?: string;
  with?: Record<string, string>;
  steps?: Step[];
};
const workflow = loadYamlFile(".github/workflows/mac-placement-probe.yml") as {
  jobs: Record<string, WorkflowJob>;
};
const leg = loadYamlFile(".github/workflows/mac-placement-probe-leg.yml") as {
  jobs: Record<string, WorkflowJob>;
};
const scriptOf = (key: string) =>
  String(
    workflow.jobs[key]?.steps?.find((step) => step.uses?.startsWith("actions/github-script@"))?.with
      ?.script,
  );

/** One of the workflow's github-script steps, run as GitHub runs it, with its `env` as GitHub sets it. */
async function runStep(
  key: "read" | "verdict",
  api: ReturnType<typeof gitHub>,
  env: Record<string, string>,
) {
  const reported = core();
  const context = { repo: project, runId: api.runId };
  await githubScript(scriptOf(key), ["github", "context", "core", "process", "require"])(
    api.github,
    context,
    reported,
    {
      ...process,
      env: { ...process.env, GITHUB_WORKSPACE: root, ATTEMPT: "1", ...env },
    },
    createRequire(import.meta.url),
  );
  return reported;
}

const vars = {
  MAC_QUEUES: JSON.stringify({ native: "macos-15", self: "self-hosted-mac" }),
};

describe("the Mac placement probe", () => {
  it("replays the recorded refusal of the called leg: later jobs read `abandoned`, the retry passed, and the leg's check stays red", async () => {
    const reading = gitHub(probeRun);
    const read = await runStep("read", reading, {});
    expect(read.outputs.get("retry")).toBe("true");
    expect(reading.annotationsRead).toEqual([REFUSED_LEG]);

    // The verdict job's `needs` results, as its log shows GitHub set them.
    const reported = await runStep("verdict", gitHub(probeRun), {
      DIRECT: "success",
      CALLED: "abandoned",
    });
    expect(reported.failed).toEqual([]);
    const [text = ""] = reported.summary.text;
    expect(text).toContain("| In this workflow | success | GitHub Actions 1000055945 |");
    expect(text).toContain("| In a called workflow | cancelled | none | 0 | yes | abandoned |");
    expect(text).toContain("| `!cancelled()` | ran |");
    expect(text).toContain("| `cancelled()` | skipped |");
    expect(text).toContain("| `failure()` | skipped |");
    expect(text).toContain("| retry on a hosted Mac | success |");
    expect(text).toContain(
      "**passed** (GitHub never placed a leg, and the retry in the same attempt passed)",
    );
    expect(text).toContain(`GitHub's annotation: \`${NEVER_PLACED} even after multiple attempts\``);
    expect(text).toContain(
      `The app's reading of this run's checks holds on 1, whatever the verdict:\n\n- ${nameOf("called")} (cancelled)`,
    );
  });

  it("counts a leg as never placed only by GitHub's own record of a refusal", () => {
    expect(refusedWords[0]?.startsWith(NEVER_PLACED)).toBe(true);
    expect(legFacts(job("direct", 1, "refused"), refusedWords)).toEqual({
      listed: true,
      id: 1,
      status: "completed",
      conclusion: "cancelled",
      runner: null,
      steps: 0,
      neverPlaced: true,
      annotation: refusedWords[0],
    });
    // A leg cancelled for a newer version, or one GitHub ran, is not a refusal.
    expect(
      legFacts(job("direct", 1, "refused"), [
        "Canceling since a higher priority waiting request for mac-placement-probe exists",
      ]).neverPlaced,
    ).toBe(false);
    expect(legFacts(job("called", 2, "failure"), []).neverPlaced).toBe(false);
    expect(legFacts(undefined, [])).toEqual({ listed: false });
  });

  it("gives the verdict a batch's follow-on job would: passed after a refusal only when the retry in the same attempt passed", () => {
    const ran = legFacts(job("direct", 1, "success"), []);
    const never = legFacts(job("direct", 1, "refused"), refusedWords);
    const broke = legFacts(job("called", 2, "failure"), []);
    expect(verdict({ direct: ran, called: ran }, undefined)).toMatchObject({
      met: false,
      passed: true,
    });
    expect(verdict({ direct: never, called: ran }, { conclusion: "success" })).toMatchObject({
      met: true,
      passed: true,
    });
    expect(verdict({ direct: never, called: never }, { conclusion: "cancelled" })).toEqual({
      met: true,
      passed: false,
      why: "GitHub never placed a leg, and the retry ended cancelled",
    });
    expect(verdict({ direct: never, called: ran }, undefined).why).toBe(
      "GitHub never placed a leg, and the retry was not listed",
    );
    // A leg that ran and failed fails the legs, whatever the retry did.
    expect(verdict({ direct: never, called: broke }, { conclusion: "success" })).toMatchObject({
      met: true,
      passed: false,
    });
  });

  it("asks for the retry only when GitHub never placed a leg, reading annotations of bare jobs alone", async () => {
    const refusedApi = gitHub(
      attempt([job("direct", 11, "refused"), job("called", 12, "success")]),
    );
    const asked = await runStep("read", refusedApi, {});
    expect(asked.outputs.get("retry")).toBe("true");
    expect(refusedApi.annotationsRead).toEqual([11]);

    const placedApi = gitHub(attempt([job("direct", 11, "success"), job("called", 12, "success")]));
    const notAsked = await runStep("read", placedApi, {});
    expect(notAsked.outputs.get("retry")).toBe("false");
    expect(placedApi.annotationsRead).toEqual([]);
  });

  it("starts the retry after a refusal whatever status the legs left, and asks where a batch's native Mac lanes go", () => {
    const retry = workflow.jobs.retry as WorkflowJob;
    expect(retry.needs).toBe("read");
    for (const cancelled of [false, true])
      for (const [asked, runs] of [
        ["true", true],
        ["false", false],
      ] as const)
        expect(
          workflowValue(
            retry.if ?? "",
            {
              needs: { read: { result: "success", outputs: { retry: asked } } },
            },
            { success: !cancelled, failure: false, always: true, cancelled },
          ),
        ).toBe(runs);
    // Unset labels follow MAC_QUEUES' native kind; a label asked for by hand wins.
    expect(workflowValue(retry["runs-on"] ?? "", { inputs: {}, vars })).toBe("macos-15");
    expect(
      workflowValue(retry["runs-on"] ?? "", {
        inputs: { retry_label: "macos-14" },
        vars,
      }),
    ).toBe("macos-14");
    expect(
      workflowValue(workflow.jobs.direct?.["runs-on"] ?? "", {
        inputs: {},
        vars: {},
      }),
    ).toBe("macos-15");
    expect(
      workflowValue(workflow.jobs.called?.with?.label ?? "", {
        inputs: {},
        vars,
      }),
    ).toBe("macos-15");
    expect(workflowValue(leg.jobs.leg?.["runs-on"] ?? "", { inputs: { label: "macos-15" } })).toBe(
      "macos-15",
    );
  });

  it("passes the legs after a refusal and a passing retry, and lists the cancelled leg the app's reading still holds on", async () => {
    const jobs = [
      job("direct", 21, "refused"),
      job("called", 22, "success"),
      job("unlessCancelled", 23, "success"),
      job("whenCancelled", 24, "skipped"),
      job("onFailure", 25, "skipped"),
      job("retry", 26, "success"),
    ];
    const checkRuns: CheckRun[] = [
      {
        name: nameOf("direct"),
        status: "completed",
        conclusion: "cancelled",
        check_suite: { id: SUITE },
      },
      {
        name: PURPOSES.called,
        status: "completed",
        conclusion: "success",
        check_suite: { id: SUITE },
      },
      {
        name: nameOf("retry"),
        status: "completed",
        conclusion: "success",
        check_suite: { id: SUITE },
      },
      // Another workflow's check at the same version is not the probe's.
      {
        name: "Branch push · Other check",
        status: "completed",
        conclusion: "failure",
        check_suite: { id: SUITE + 1 },
      },
    ];
    const reported = await runStep("verdict", gitHub(attempt(jobs, checkRuns)), {
      DIRECT: "cancelled",
      CALLED: "success",
    });
    expect(reported.failed).toEqual([]);
    const [text = ""] = reported.summary.text;
    expect(text).toContain("GitHub never placed at least one leg");
    expect(text).toContain("| In this workflow | cancelled | none | 0 | yes | cancelled |");
    expect(text).toContain("| `!cancelled()` | ran |");
    expect(text).toContain("| `cancelled()` | skipped |");
    expect(text).toContain("| retry on a hosted Mac | success |");
    expect(text).toContain(
      "**passed** (GitHub never placed a leg, and the retry in the same attempt passed)",
    );
    expect(text).toContain(`GitHub's annotation: \`${refusedWords[0]}\``);
    expect(text).toContain(
      `The app's reading of this run's checks holds on 1, whatever the verdict:\n\n- ${nameOf("direct")} (cancelled)`,
    );
  });

  it("fails the run when the retry was refused too, and says so when GitHub placed both legs", async () => {
    const twice = await runStep(
      "verdict",
      gitHub(
        attempt([
          job("direct", 31, "refused"),
          job("called", 32, "success"),
          job("retry", 33, "refused"),
        ]),
      ),
      { DIRECT: "cancelled", CALLED: "success" },
    );
    expect(twice.failed).toEqual([
      "The legs failed: GitHub never placed a leg, and the retry ended cancelled.",
    ]);

    const none = await runStep(
      "verdict",
      gitHub(attempt([job("direct", 41, "success"), job("called", 42, "success")])),
      { DIRECT: "success", CALLED: "success" },
    );
    expect(none.failed).toEqual([]);
    expect(none.summary.text[0]).toContain(
      "GitHub placed both legs, so this attempt met no refusal",
    );
    expect(none.summary.text[0]).toContain("| retry on a hosted Mac | not listed |");
    expect(none.summary.text[0]).toContain("has no red check");
  });
});
