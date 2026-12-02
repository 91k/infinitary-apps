import { describe, expect, it } from "vitest";
import { checkJourneys, chosenJourneys } from "../scripts/windows-journeys.ts";
import { loadYamlFile, workflowValue } from "./helpers/releaseWorkflows";

// The captain's pick on INF-7512's velocity review: "Let a Windows check
// request run only the journeys it names, on an installer kept from an
// earlier run with the same build files. ... The trade: such a round is a
// diagnostic, and the batch still runs the whole Windows check."

type Step = {
  name?: string;
  id?: string;
  if?: string;
  run?: string;
  uses?: string;
  env?: Record<string, string>;
  with?: Record<string, string>;
};
type Job = { outputs: Record<string, string>; steps: Step[] };
const { jobs } = loadYamlFile(".github/workflows/windows.yml") as {
  jobs: Record<"build" | "check", Job>;
};
const { build, check } = jobs;
/** A build step's `if:`, or one of its `env` values. */
const of = (id: string, field: "if" | "LOOK") => {
  const found = build.steps.find((s) => s.id === id);
  return String(field === "if" ? found?.if : found?.env?.[field]);
};

describe("the journeys a Windows check request names", () => {
  const known = ["card-overlay-windows", "installed-windows"];

  it("are every journey when it names none", () => {
    expect(chosenJourneys("", known)).toEqual([]);
    expect(chosenJourneys("  ", known)).toEqual([]);
  });

  it("read names as a person copies them, with commas, the folder or .spec.ts", () => {
    expect(
      chosenJourneys("tests/windows/card-overlay-windows.spec.ts, installed-windows", known),
    ).toEqual(["card-overlay-windows", "installed-windows"]);
  });

  it("refuse a name that is no journey, naming the ones there are", () => {
    expect(() => chosenJourneys("installed-windows overlay", known)).toThrow(
      "overlay is not a journey the Windows check runs; it runs card-overlay-windows, installed-windows.",
    );
  });

  it("leave out the update check's journey, which runs in its own job", () => {
    const journeys = checkJourneys();
    expect(journeys).toContain("installed-windows");
    expect(journeys).not.toContain("windows-update");
  });
});

describe("windows.yml's check job", () => {
  const ran = (journeys: string, guard: string | undefined) =>
    guard === undefined
      ? true
      : workflowValue(guard, { needs: { build: { outputs: { journeys } } } });

  it.each(checkJourneys())("runs %s only when the request names it or names none", (journey) => {
    const runs = check.steps.filter((s) => s.run?.includes(`tests/windows/${journey}.spec.ts`));
    expect(runs).not.toHaveLength(0);
    for (const s of runs) {
      expect(ran("", s.if)).toBe(true);
      expect(ran(journey, s.if)).toBe(true);
      expect(ran(`some-other ${journey}`, s.if)).toBe(true);
      expect(ran("some-other", s.if)).toBe(false);
      expect(ran(`${journey}-longer`, s.if)).toBe(false);
    }
  });

  it("puts Git for Windows in place only for a card overlay check without the installer journey before it", () => {
    const step = check.steps.find((s) => s.name?.startsWith("Put Git for Windows in place"));
    expect(ran("card-overlay-windows", step?.if)).toBe(true);
    expect(ran("installed-windows card-overlay-windows", step?.if)).toBe(false);
    expect(ran("", step?.if)).toBe(false);
    expect(ran("installed-windows", step?.if)).toBe(false);
  });
});

describe("windows.yml's build", () => {
  const request = (inputs: Record<string, unknown>) => ({
    github: { event_name: "workflow_dispatch", workflow: "windows" },
    inputs: { update_check: false, journeys: "", ...inputs },
  });
  // batch-checks.yml calls windows.yml; GitHub names the caller's workflow and event.
  const batch = {
    github: { event_name: "pull_request", workflow: "batch-checks" },
    inputs: {
      trigger: "Merge batch",
      ref: "a".repeat(40),
      version: "",
      hosted: false,
      rounds: "1",
    },
  };

  it("lets a batch build its own installer and check every journey", () => {
    expect(workflowValue(of("journeys", "if"), batch)).toBe(false);
    expect(workflowValue(of("reuse", "if"), batch)).toBe(false);
    const skipped = {
      ...batch,
      steps: {
        reuse: { outputs: {} },
        journeys: { outputs: {} },
        installer: { outputs: { sums: "x" } },
        kept: { outputs: {} },
      },
    };
    expect(workflowValue(of("installer", "if"), skipped)).toBe(true);
    expect(workflowValue(String(build.outputs.installer), skipped)).toBe("windows-installer");
  });

  it("looks for a kept installer only on a request that names its journeys", () => {
    const look = of("reuse", "LOOK");
    expect(workflowValue(look, { ...request({}), steps: { journeys: { outputs: {} } } })).toBe("");
    expect(
      workflowValue(look, {
        ...request({ journeys: "installed-windows" }),
        steps: { journeys: { outputs: { journeys: "installed-windows" } } },
      }),
    ).toBe("true");
  });

  it("builds nothing and hands on the earlier run's installer when one was kept", () => {
    const reused = {
      ...request({ journeys: "installed-windows" }),
      github: { event_name: "workflow_dispatch", workflow: "windows", run_id: "200" },
      steps: {
        reuse: { outputs: { key: "k", run: "101" } },
        installer: { outputs: {} },
        kept: { outputs: { sums: "s  a.exe" } },
      },
    };
    expect(workflowValue(of("installer", "if"), reused)).toBe(false);
    expect(workflowValue(String(build.outputs.installer), reused)).toBe("windows-installer-k");
    expect(workflowValue(String(build.outputs.installer_run), reused)).toBe("101");
    expect(workflowValue(String(build.outputs.sums), reused)).toBe("s  a.exe");
  });
});
