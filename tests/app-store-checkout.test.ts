import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { loadYamlFile, workflowString } from "./helpers/releaseWorkflows";
import { scratchDir } from "./helpers/scratchDirs.ts";

// INF-7401's approved plan, piece 3: the App Store step sends only a version whose listing record merged to main, from
// the commit that approved it (docs/ios.md, "App Store releases"). This runs each job's own checkout script with real git.

type Workflow = {
  jobs: Record<
    string,
    {
      steps: {
        name?: string;
        run?: string;
        env?: Record<string, string>;
        with?: Record<string, unknown>;
      }[];
    }
  >;
};
const workflow = loadYamlFile(".github/workflows/app-store.yml") as Workflow;
const settingsPath = "packaging/app-store/app-review.config.json";
const settings = JSON.parse(readFileSync(settingsPath, "utf8"));
const legacySettings = {
  ...settings,
  env: { ...settings.env, monitorVariableToken: "APP_STORE_VARIABLE_TOKEN" },
};
// Fixture commits and the workflow's own checkout read no global or system git settings, so this computer's signing or
// hooks never run.
const gitEnv = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" };

// INF-8006: a listing commit older than the token removal remains approved without restoring that credential.
describe("the App Store step's checkout", () => {
  it.each(["prepare", "apple"])("checks out the approved record's commit in %s", (job) => {
    const checkout = workflow.jobs[job]?.steps.find(
      (each) => each.name === "Check out the commit that approved this version's listing record",
    );
    expect(checkout?.run).toBeDefined();
    const repo = scratchDir("app-store-checkout-");
    const temp = scratchDir("app-store-checkout-settings-");
    const git = (...args: string[]) =>
      execFileSync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.com", ...args], {
        cwd: repo,
        env: gitEnv,
        encoding: "utf8",
      }).trim();
    git("init", "-q", "-b", "main");
    mkdirSync(join(repo, "packaging/app-store/manifests"), { recursive: true });
    writeFileSync(join(repo, "packaging/app-store/manifests/1.0.0.json"), "{}\n");
    writeFileSync(join(repo, settingsPath), JSON.stringify(legacySettings));
    git("add", ".");
    git("commit", "-q", "-m", "approve 1.0.0");
    const approved = git("rev-parse", "HEAD");
    writeFileSync(
      join(repo, settingsPath),
      JSON.stringify({ ...settings, app: { ...settings.app, name: "Later name" } }),
    );
    git("commit", "-qam", "later settings");
    const later = git("rev-parse", "HEAD");
    // GitHub runs a step's script with bash -e and pipefail.
    const run = (version: string) =>
      spawnSync("bash", ["--noprofile", "--norc", "-eo", "pipefail", "-c", checkout?.run ?? ""], {
        cwd: repo,
        encoding: "utf8",
        env: { ...gitEnv, APP_STORE_VERSION: version, RUNNER_TEMP: temp },
      });
    const missing = run("9.9.9");
    expect(missing.status).toBe(1);
    expect(missing.stdout).toContain(
      "::error::No approved listing record at packaging/app-store/manifests/9.9.9.json on main",
    );
    expect(git("rev-parse", "HEAD")).toBe(later);
    expect(run("1.0.0").status).toBe(0);
    expect(git("rev-parse", "HEAD")).toBe(approved);
    expect(git("diff-index", "--name-only", "HEAD", "--")).toBe("");
    const consumer = workflow.jobs[job]?.steps.find(
      (each) =>
        each.name ===
        (job === "prepare"
          ? "Open the submission's journal"
          : "Check the record, listing, pictures and evidence"),
    );
    const effective = workflowString(consumer?.env?.APP_REVIEW_CONFIG ?? "", {
      github: { workspace: repo },
      runner: { temp },
    });
    expect(JSON.parse(readFileSync(effective, "utf8"))).toEqual(settings);
  });
});

// INF-8006: submission uses the journal, and missing TestFlight contact must still prevent the tool from running.
// Run the production shell while substituting the processes that would reach GitHub or Apple.
describe("the App Store step's run with Apple", () => {
  const apple = workflow.jobs.apple?.steps.find(
    (each) => each.name === "Run the shared tool's step with Apple",
  );
  const reviewDetails = { ...settings.reviewDetails, contactFirstName: "Review" };
  const run = (mode: string, contactFails = false) => {
    const folder = scratchDir("app-store-apple-step-");
    mkdirSync(join(folder, "bin"));
    writeFileSync(
      join(folder, "bin/node"),
      `#!/bin/bash
if [ "$1" = scripts/app-store.ts ]; then
  printf '%s\n' "$2" >> "$RUNNER_TEMP/calls"
  [ "$2" = contact ] && [ ${contactFails ? "1" : "0"} = 0 ] || exit 1
  [ "$3" = --out ] || exit 2
  [ "$APP_STORE_CONNECT_KEY_ID:$APP_STORE_CONNECT_ISSUER_ID:$APP_STORE_CONNECT_API_KEY" = "test-key-id:test-issuer:dGVzdA==" ] || exit 3
  [ "\${GITHUB_TOKEN+x}" = "" ] || exit 4
  cp "$RUNNER_TEMP/contact-output.json" "$4"
else
  printf '%s\n' "$1 $2" >> "$RUNNER_TEMP/calls"
  cp "$APP_REVIEW_CONFIG" "$RUNNER_TEMP/tool-config.json" &&
    [ "$GITHUB_TOKEN" = "test-github-token" ] && [ "\${APP_STORE_VARIABLE_TOKEN+x}" = "" ] &&
    [ "$APP_STORE_CONNECT_KEY_ID:$APP_STORE_CONNECT_ISSUER_ID:$APP_STORE_CONNECT_API_KEY" = "test-key-id:test-issuer:dGVzdA==" ]
fi
`,
    );
    chmodSync(join(folder, "bin/node"), 0o755);
    writeFileSync(join(folder, "app-store-evidence"), "evidence");
    writeFileSync(
      join(folder, "contact-output.json"),
      JSON.stringify({ ...legacySettings, reviewDetails }),
    );
    const stepEnv = Object.fromEntries(
      Object.entries(apple?.env ?? {}).map(([name, value]) => [
        name,
        workflowString(value, {
          runner: { temp: folder },
          github: { token: "test-github-token" },
          inputs: { mode, version: "1.0.0", confirm: "1.0.0" },
          secrets: {
            COMPANY_APP_STORE_CONNECT_KEY_ID: "test-key-id",
            COMPANY_APP_STORE_CONNECT_ISSUER_ID: "test-issuer",
            COMPANY_APP_STORE_CONNECT_API_KEY: "dGVz\ndA==",
          },
        }),
      ]),
    );
    const toolConfig = stepEnv.APP_REVIEW_CONFIG;
    if (!toolConfig) throw new Error("The Apple step does not name its temporary settings file");
    const result = spawnSync(
      "bash",
      ["--noprofile", "--norc", "-eo", "pipefail", "-c", apple?.run ?? ""],
      {
        cwd: folder,
        encoding: "utf8",
        env: {
          PATH: `${join(folder, "bin")}:${process.env.PATH}`,
          RUNNER_TEMP: folder,
          ...stepEnv,
        },
      },
    );
    const calls = existsSync(join(folder, "calls"))
      ? readFileSync(join(folder, "calls"), "utf8").trim().split("\n")
      : [];
    const received = join(folder, "tool-config.json");
    return {
      status: result.status,
      calls,
      toolSettings: existsSync(received) ? JSON.parse(readFileSync(received, "utf8")) : undefined,
      settingsKept: [toolConfig, `${toolConfig}.contact`].some((file) => existsSync(file)),
    };
  };

  it("reaches the tool to submit without a variables credential", () => {
    expect(run("submit")).toEqual({
      status: 0,
      calls: ["contact", ".app-review-submit/app_review_pipeline.js submit"],
      toolSettings: { ...settings, reviewDetails },
      settingsKept: false,
    });
  });

  it.each(["create-version", "assemble"])("runs %s without a variables credential", (mode) => {
    expect(run(mode)).toEqual({
      status: 0,
      calls: ["contact", `.app-review-submit/app_review_pipeline.js ${mode}`],
      toolSettings: { ...settings, reviewDetails },
      settingsKept: false,
    });
  });

  it("submits nothing when TestFlight's contact cannot be read", () => {
    expect(run("submit", true)).toEqual({ status: 1, calls: ["contact"], settingsKept: false });
  });

  it.each(["create-version", "assemble"])(
    "stops %s when TestFlight's contact cannot be read",
    (mode) => {
      expect(run(mode, true)).toEqual({ status: 1, calls: ["contact"], settingsKept: false });
    },
  );
});

// INF-8006: production uses only SSH, so an absent deploy key must stop before checkout can try HTTPS.
describe("the production App Store tool checkout", () => {
  const watch = loadYamlFile(".github/workflows/app-store-watch.yml") as Workflow;
  it.each([
    ["prepare", workflow.jobs.prepare],
    ["apple", workflow.jobs.apple],
    ["watch", watch.jobs.watch],
  ] as const)("stops %s before checkout when the deploy key is missing", (_name, job) => {
    const steps = job?.steps ?? [];
    const checkout = steps.findIndex(
      (each) => each.with?.repository === "kunchenguid/app-review-submit",
    );
    expect(checkout).toBeGreaterThan(0);
    const guard = steps[checkout - 1];
    expect(guard?.name).toBe("Check the release environment holds the deploy key");
    const work = scratchDir("app-store-deploy-key-");
    const run = (key: string) =>
      spawnSync("bash", ["--noprofile", "--norc", "-eo", "pipefail", "-c", guard?.run ?? ""], {
        cwd: work,
        encoding: "utf8",
        env: {
          ...gitEnv,
          DEPLOY_KEY_SET: workflowString(guard?.env?.DEPLOY_KEY_SET ?? "", {
            secrets: { APP_REVIEW_SUBMIT_DEPLOY_KEY: key },
          }),
        },
      });
    expect(run("present").status).toBe(0);
    const missing = run("");
    expect(missing.status).toBe(1);
    expect(missing.stdout).toContain("::error::Add APP_REVIEW_SUBMIT_DEPLOY_KEY");
  });
});

// INF-8022: the App Store preflight's tool job is the proof that the deploy key checks out the pinned tool, so its own
// scripts must refuse a missing key, a checkout off the pin, one fetched over HTTPS and one that kept a credential.
// This runs them on a real git checkout laid out as actions/checkout leaves it.
describe("the App Store preflight's tool checkout", () => {
  const steps =
    (loadYamlFile(".github/workflows/app-store-preflight.yml") as Workflow).jobs.tool?.steps ?? [];
  const present = steps.find(
    (each) => each.name === "Check the release environment holds the deploy key",
  );
  const checked = steps.find(
    (each) =>
      each.name === "Check the tool is at the pin, fetched over SSH, with no credential kept",
  );
  const run = (script: string | undefined, cwd: string, env: Record<string, string>) =>
    spawnSync("bash", ["--noprofile", "--norc", "-eo", "pipefail", "-c", script ?? ""], {
      cwd,
      encoding: "utf8",
      env: { ...gitEnv, ...env },
    });

  it("stops by name when the release environment has no deploy key", () => {
    const work = scratchDir("app-store-preflight-key-");
    expect(run(present?.run, work, { DEPLOY_KEY_SET: "true" }).status).toBe(0);
    const missing = run(present?.run, work, { DEPLOY_KEY_SET: "false" });
    expect(missing.status).toBe(1);
    expect(missing.stdout).toContain("::error::Add APP_REVIEW_SUBMIT_DEPLOY_KEY");
  });

  it("refuses a tool checkout off the pin, over HTTPS or keeping a credential", () => {
    const work = scratchDir("app-store-preflight-tool-");
    const tool = join(work, ".app-review-submit");
    mkdirSync(tool);
    const git = (...args: string[]) =>
      execFileSync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.com", ...args], {
        cwd: tool,
        env: gitEnv,
        encoding: "utf8",
      }).trim();
    git("init", "-q", "-b", "main");
    git("commit", "-q", "--allow-empty", "-m", "tool");
    git("remote", "add", "origin", "git@github.com:kunchenguid/app-review-submit.git");
    const head = git("rev-parse", "HEAD");
    const check = (pin = head) => run(checked?.run, work, { APP_REVIEW_SUBMIT_COMMIT: pin });

    const passed = check();
    expect(passed.status).toBe(0);
    expect(passed.stdout).toContain(
      `Checked out kunchenguid/app-review-submit at ${head} over SSH with the deploy key`,
    );
    const offPin = check("0".repeat(40));
    expect(offPin.status).toBe(1);
    expect(offPin.stdout).toContain(`::error::The tool checked out at ${head}`);
    git("remote", "set-url", "origin", "https://github.com/kunchenguid/app-review-submit");
    const https = check();
    expect(https.status).toBe(1);
    expect(https.stdout).toContain("not over SSH with the deploy key");
    git("remote", "set-url", "origin", "git@github.com:kunchenguid/app-review-submit.git");
    for (const [key, value] of [
      ["core.sshCommand", "ssh -i /tmp/key"],
      ["http.https://github.com/.extraheader", "AUTHORIZATION: basic eA=="],
    ] as const) {
      git("config", "--local", key, value);
      const kept = check();
      expect(kept.status, key).toBe(1);
      expect(kept.stdout, key).toContain("::error::The tool's checkout kept a credential");
      git("config", "--local", "--unset", key);
    }
    expect(check().status).toBe(0);
  });
});
