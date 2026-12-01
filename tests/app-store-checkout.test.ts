import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { loadYamlFile } from "./helpers/releaseWorkflows";
import { scratchDir } from "./helpers/scratchDirs.ts";

// INF-7401's approved plan, piece 3: the App Store step sends only a version whose listing record merged to main, from
// the commit that approved it (docs/ios.md, "App Store releases"). This runs each job's own checkout script with real git.

type Workflow = {
  jobs: Record<
    string,
    { steps: { name?: string; run?: string; with?: Record<string, unknown> }[] }
  >;
};
const workflow = loadYamlFile(".github/workflows/app-store.yml") as Workflow;
// Fixture commits and the workflow's own checkout read no global or system git settings, so this computer's signing or
// hooks never run.
const gitEnv = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" };

describe("the App Store step's checkout", () => {
  it.each(["prepare", "apple"])("checks out the approved record's commit in %s", (job) => {
    const checkout = workflow.jobs[job]?.steps.find(
      (each) => each.name === "Check out the commit that approved this version's listing record",
    );
    expect(checkout?.run).toBeDefined();
    const repo = scratchDir("app-store-checkout-");
    const git = (...args: string[]) =>
      execFileSync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.com", ...args], {
        cwd: repo,
        env: gitEnv,
        encoding: "utf8",
      }).trim();
    git("init", "-q", "-b", "main");
    mkdirSync(join(repo, "packaging/app-store/manifests"), { recursive: true });
    writeFileSync(join(repo, "packaging/app-store/manifests/1.0.0.json"), "{}\n");
    git("add", ".");
    git("commit", "-q", "-m", "approve 1.0.0");
    const approved = git("rev-parse", "HEAD");
    git("commit", "-q", "--allow-empty", "-m", "later work");
    const later = git("rev-parse", "HEAD");
    // GitHub runs a step's script with bash -e and pipefail.
    const run = (version: string) =>
      spawnSync("bash", ["--noprofile", "--norc", "-eo", "pipefail", "-c", checkout?.run ?? ""], {
        cwd: repo,
        encoding: "utf8",
        env: { ...gitEnv, APP_STORE_VERSION: version },
      });
    const missing = run("9.9.9");
    expect(missing.status).toBe(1);
    expect(missing.stdout).toContain(
      "::error::No approved listing record at packaging/app-store/manifests/9.9.9.json on main",
    );
    expect(git("rev-parse", "HEAD")).toBe(later);
    expect(run("1.0.0").status).toBe(0);
    expect(git("rev-parse", "HEAD")).toBe(approved);
  });
});

// The proof run on INF-7413 found the shared tool finishes a first submission only when the watch's variable exists, so
// the Apple step creates it before the tool submits, and only then. This runs that step's own script with a stand-in
// for node that records what it was asked to run.
describe("the App Store step's run with Apple", () => {
  const apple = workflow.jobs.apple?.steps.find(
    (each) => each.name === "Run the shared tool's step with Apple",
  );
  const run = (mode: string, failing = "") => {
    const folder = scratchDir("app-store-apple-step-");
    mkdirSync(join(folder, "bin"));
    writeFileSync(
      join(folder, "bin/node"),
      `#!/bin/bash\necho "$*" >> "${folder}/calls"\n[ "$1" != "${failing}" ]\n`,
    );
    chmodSync(join(folder, "bin/node"), 0o755);
    writeFileSync(join(folder, "app-store-evidence"), "evidence");
    const result = spawnSync(
      "bash",
      ["--noprofile", "--norc", "-eo", "pipefail", "-c", apple?.run ?? ""],
      {
        cwd: folder,
        encoding: "utf8",
        env: {
          PATH: `${join(folder, "bin")}:${process.env.PATH}`,
          MODE: mode,
          RUNNER_TEMP: folder,
          COMPANY_KEY_ID: "id",
          COMPANY_ISSUER_ID: "issuer",
          COMPANY_API_KEY: "key",
        },
      },
    );
    const calls = existsSync(join(folder, "calls"))
      ? readFileSync(join(folder, "calls"), "utf8").trim().split("\n")
      : [];
    return { status: result.status, calls };
  };

  it("creates the watch's variable before the tool submits", () => {
    expect(run("submit")).toEqual({
      status: 0,
      calls: [
        "scripts/app-store.ts watch-variable",
        ".app-review-submit/app_review_pipeline.js submit",
      ],
    });
  });

  it.each(["create-version", "assemble"])("leaves the variable alone in %s", (mode) => {
    expect(run(mode)).toEqual({
      status: 0,
      calls: [`.app-review-submit/app_review_pipeline.js ${mode}`],
    });
  });

  it("submits nothing when the variable cannot be created", () => {
    expect(run("submit", "scripts/app-store.ts")).toEqual({
      status: 1,
      calls: ["scripts/app-store.ts watch-variable"],
    });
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
