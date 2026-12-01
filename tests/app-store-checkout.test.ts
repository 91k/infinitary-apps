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
// the Apple step creates it before the tool submits, and only then. INF-8006 requires contact settings before the
// Apple step creates that variable or runs the tool. The earlier prepare job can still open the journal.
// This runs the step's own script, substituting the processes that would reach GitHub or Apple.
describe("the App Store step's run with Apple", () => {
  const apple = workflow.jobs.apple?.steps.find(
    (each) => each.name === "Run the shared tool's step with Apple",
  );
  const run = (mode: string, failing = "") => {
    const folder = scratchDir("app-store-apple-step-");
    mkdirSync(join(folder, "bin"));
    writeFileSync(
      join(folder, "bin/node"),
      `#!/bin/bash
if [ "$1" = scripts/app-store.ts ]; then
  printf '%s\n' "$2" >> "$RUNNER_TEMP/calls"
  [ "$2" != ${JSON.stringify(failing)} ] || exit 1
  if [ "$2" = contact ]; then
    [ "$3" = --out ] && [ "$4" = "$APP_REVIEW_CONFIG" ] || exit 2
    [ "$APP_STORE_CONNECT_KEY_ID:$APP_STORE_CONNECT_ISSUER_ID:$APP_STORE_CONNECT_API_KEY" = "test-key-id:test-issuer:dGVzdA==" ] || exit 3
    [ "\${GITHUB_TOKEN+x}\${APP_STORE_VARIABLE_TOKEN+x}" = "" ] || exit 4
    printf '%s\n' '{}' > "$4"
  elif [ "$2" = watch-variable ]; then
    [ "\${GITHUB_TOKEN+x}\${APP_STORE_CONNECT_KEY_ID+x}\${APP_STORE_CONNECT_ISSUER_ID+x}\${APP_STORE_CONNECT_API_KEY+x}" = "" ] || exit 5
    [ "$APP_STORE_VARIABLE_TOKEN" = "test-variable-token" ] || exit 6
  fi
else
  printf '%s\n' "$1 $2" >> "$RUNNER_TEMP/calls"
  test -f "$APP_REVIEW_CONFIG" &&
    [ "$GITHUB_TOKEN:$APP_STORE_VARIABLE_TOKEN" = "test-github-token:test-variable-token" ] &&
    [ "$APP_STORE_CONNECT_KEY_ID:$APP_STORE_CONNECT_ISSUER_ID:$APP_STORE_CONNECT_API_KEY" = "test-key-id:test-issuer:dGVzdA==" ]
fi
`,
    );
    chmodSync(join(folder, "bin/node"), 0o755);
    writeFileSync(join(folder, "app-store-evidence"), "evidence");
    const stepEnv = Object.fromEntries(
      Object.entries(apple?.env ?? {}).map(([name, value]) => [
        name,
        workflowString(value, {
          runner: { temp: folder },
          github: { token: "test-github-token" },
          inputs: { mode, version: "1.0.0", confirm: "1.0.0" },
          secrets: {
            APP_STORE_VARIABLE_TOKEN: "test-variable-token",
            COMPANY_APP_STORE_CONNECT_KEY_ID: "test-key-id",
            COMPANY_APP_STORE_CONNECT_ISSUER_ID: "test-issuer",
            COMPANY_APP_STORE_CONNECT_API_KEY: "dGVz\ndA==",
          },
        }),
      ]),
    );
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
    return {
      status: result.status,
      calls,
      settingsKept: existsSync(join(folder, "app-review.config.json")),
    };
  };

  it("creates the watch's variable before the tool submits", () => {
    expect(run("submit")).toEqual({
      status: 0,
      calls: ["contact", "watch-variable", ".app-review-submit/app_review_pipeline.js submit"],
      settingsKept: false,
    });
  });

  it.each(["create-version", "assemble"])("leaves the variable alone in %s", (mode) => {
    expect(run(mode)).toEqual({
      status: 0,
      calls: ["contact", `.app-review-submit/app_review_pipeline.js ${mode}`],
      settingsKept: false,
    });
  });

  it("submits nothing when the variable cannot be created", () => {
    expect(run("submit", "watch-variable")).toEqual({
      status: 1,
      calls: ["contact", "watch-variable"],
      settingsKept: false,
    });
  });

  // INF-8006: a missing contact must stop the Apple step before the watch variable or the shared tool can write.
  it("stops before writing when TestFlight's contact cannot be read", () => {
    expect(run("submit", "contact")).toEqual({
      status: 1,
      calls: ["contact"],
      settingsKept: false,
    });
  });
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
