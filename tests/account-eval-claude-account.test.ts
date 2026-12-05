import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { approvalCases } from "../scripts/evals/approvalHandoff.ts";
import {
  type AccountModel,
  approvalEvaluation,
  claudeCrewFolder,
  claudeRoleFolders,
  runEvaluation,
} from "../scripts/evals/runner.ts";
import { CLAUDE_FOLDER_FILE } from "../src/core/claude/claudeAuth.ts";
import { claudeEnvFor } from "../src/core/claude/claudeCli.ts";
import { startMockProvider } from "./e2e/mockProvider.ts";
import { boxedClaudeFactory, disposableClaudeFolder, options } from "./helpers/accountEvalRun.ts";
import { scratchDir } from "./helpers/scratchDirs.ts";

// The live run's case is the boxed client's cold start, as in `tests/account-eval.test.ts`.
vi.setConfig({ testTimeout: 30_000 });
let closeProvider: (() => Promise<void>) | undefined;
afterEach(async () => {
  await closeProvider?.();
  closeProvider = undefined;
  vi.unstubAllEnvs();
});

// INF-9135: a live run spends the allowance of the account the captain approved on its sheet. The
// running app leases only the folder its crewmate's client runs in, so a Claude role runs nowhere else.
describe("a live Claude role spends the account its sheet names", () => {
  it("binds each Claude role to its account's folder, and only where the client runs, in every case", () => {
    const root = scratchDir("eval-claude-folders-");
    const home = join(root, "home");
    // The Terminal's `~/.claude`, where an account connected before accounts had folders signs in.
    vi.stubEnv("HOME", home);
    const terminal = join(home, ".claude");
    const ownFolder = (id: string) => join(home, `.claude-infinitary-${id}`);
    const named: AccountModel = {
      accountId: "acct_named",
      accountLabel: "Named account",
      provider: "anthropic-claude",
      model: "claude-opus-5-5",
      backend: "claude",
    };
    const piRole: AccountModel = {
      accountId: "acct_pi",
      accountLabel: "Pi account",
      provider: "openrouter",
      model: "mock-1",
      backend: "pi",
    };
    // Bound: 2 account kinds x 5 standings x 3 client folders x 2 role layouts = 60 cases.
    let cases = 0;
    for (const kind of ["own-folder", "terminal-login"] as const)
      for (const standing of [
        "ready",
        "missing",
        "disabled",
        "other-provider",
        "cut-off",
      ] as const) {
        const profile = join(root, `${kind}-${standing}`);
        const record = (id: string, providerId: string, configDir?: string) => {
          const dir = join(profile, "accounts", providerId, id);
          mkdirSync(dir, { recursive: true });
          if (configDir)
            writeFileSync(join(dir, CLAUDE_FOLDER_FILE), JSON.stringify({ version: 1, configDir }));
        };
        const accounts: Record<string, unknown>[] = [
          {
            id: "acct_other",
            providerId: "anthropic-claude",
            kind: "subscription_oauth",
            label: "Another Claude account",
            enabled: true,
            createdAt: 1,
          },
        ];
        record("acct_other", "anthropic-claude", ownFolder("other"));
        if (standing !== "missing") {
          const providerId = standing === "other-provider" ? "openrouter" : "anthropic-claude";
          accounts.push({
            id: "acct_named",
            providerId,
            kind: standing === "other-provider" ? "api_key" : "subscription_oauth",
            label: "Named account",
            enabled: standing !== "disabled",
            createdAt: 1,
            ...(standing === "cut-off"
              ? { cutOff: { class: "signed_out", since: 1, stamp: {} } }
              : {}),
          });
          record("acct_named", providerId, kind === "own-folder" ? ownFolder("named") : undefined);
        }
        writeFileSync(
          join(profile, "accounts", "registry.json"),
          JSON.stringify({ version: 1, pins: {}, accounts }),
        );
        const accountFolder = kind === "own-folder" ? ownFolder("named") : terminal;
        for (const client of ["its-folder", "another-account", "terminal"] as const) {
          const clientFolder =
            client === "its-folder"
              ? accountFolder
              : client === "another-account"
                ? ownFolder("other")
                : terminal;
          // The environment the app gives a crewmate's client running in that folder.
          const crewFolder = claudeCrewFolder(
            claudeEnvFor({ HOME: home, PATH: process.env.PATH }, clientFolder),
          );
          for (const layout of ["firstmate-only", "both-roles"] as const) {
            cases++;
            const label = `${kind} ${standing} ${client} ${layout}`;
            const roles = { firstmate: named, builder: layout === "both-roles" ? named : piRole };
            const folders = () => claudeRoleFolders(profile, roles, crewFolder);
            if (standing !== "ready")
              expect(folders, label).toThrow("no longer matches the approved run sheet");
            else if (clientFolder !== accountFolder)
              expect(folders, label).toThrow("the account the Claude crewmate's client runs on");
            else
              expect(folders(), label).toEqual(
                layout === "both-roles"
                  ? { firstmate: accountFolder, builder: accountFolder }
                  : { firstmate: accountFolder },
              );
          }
        }
      }
    expect(cases).toBe(60);
  });
  it("refuses a Claude role naming another account than the client's before it uses the approved sheet", async () => {
    const root = scratchDir("eval-crew-account-refusal-");
    const opts = options(root, "claude");
    let connects = 0;
    const deps = {
      module: { ...approvalEvaluation, cases: approvalCases.slice(0, 1) },
      factory: async () => {
        connects++;
        throw new Error("Must not connect");
      },
      scratch: () => scratchDir("eval-case-"),
      crewClient: () => true,
      // The crewmate's client runs on the Terminal's login, not the named account's own folder.
      crewFolder: join(root, "home", ".claude"),
    };
    const dry = await runEvaluation(opts, deps);
    await expect(
      runEvaluation(
        { ...opts, live: true, claudeCrewTurn: true, approvedHash: dry.sheetHash },
        deps,
      ),
    ).rejects.toThrow("the account the Claude crewmate's client runs on");
    expect(connects).toBe(0);
    expect(existsSync(join(opts.out, "run-started.json"))).toBe(false);
  });
  it("opens a live run's sessions in the named account's own folder, never the Terminal's", async () => {
    const root = scratchDir("eval-claude-account-folder-");
    const api = await startMockProvider();
    closeProvider = api.close;
    const opts = options(root, "claude");
    const test = approvalCases.find((row) => row.role === "firstmate");
    if (!test) throw new Error("Approval handoff has a first mate case");
    const deps = {
      module: { ...approvalEvaluation, cases: [test] },
      scratch: () => scratchDir("eval-case-"),
      factory: boxedClaudeFactory(root, api.port),
      crewClient: () => true,
      crewFolder: disposableClaudeFolder(root),
    };
    const dry = await runEvaluation(opts, deps);
    await runEvaluation(
      { ...opts, live: true, claudeCrewTurn: true, approvedHash: dry.sheetHash },
      deps,
    );
    const record = JSON.parse(readFileSync(join(opts.out, `${test.id}.json`), "utf8"));
    expect(record).toMatchObject({ ending: "normal" });
    // The client keeps each session's transcript in the folder it ran in.
    const transcripts = (folder: string) =>
      existsSync(folder)
        ? readdirSync(folder, { recursive: true }).filter((file) => String(file).endsWith(".jsonl"))
        : [];
    expect(transcripts(join(disposableClaudeFolder(root), "projects"))).not.toEqual([]);
    expect(transcripts(join(root, "home", ".claude"))).toEqual([]);
  });
});
