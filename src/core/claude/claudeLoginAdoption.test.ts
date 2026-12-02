import { mkdirSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { AuthNotice } from "@shared/providers";
import { CLAUDE_PROVIDER_ID } from "@shared/providers";
import { describe, expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import type { HostKeychain, HostKeychainOutcome, HostKeychainQuery } from "../host";
import type { AuthInteractionBridge } from "../pi/piAuth";
import {
  CLAUDE_LOGIN_UNFINISHED_TEXT,
  CLAUDE_LOGIN_UNFINISHED_THERE_TEXT,
  CLAUDE_LOGIN_UNREADABLE_THERE_TEXT,
  ClaudeAuthBackend,
} from "./claudeAuth";
import type { RunClaude } from "./claudeCli";
import { keychainAccountName, readClaudeStore } from "./claudeQuota";
import { resetStoreLeasesForTest, runExclusiveStoreTask } from "./claudeStoreLease";

/**
 * Connecting Claude adopts a usable default login and starts a replacement
 * only from current, consistent evidence. These cases exercise that decision
 * through the account backend and the evidence reader, with injected clients
 * and Keychain answers under a scratch home. They never touch a real
 * credential or Keychain. Only a computer that runs work (`pasteCode`) still
 * stands its accounts on the default login; on this computer each account
 * signs in into a new folder of its own, so there is nothing to adopt.
 */

const ENV = { HOME: "", USER: "kun" };

function home(): { home: string; dir: string; env: NodeJS.ProcessEnv } {
  const root = scratchDir("infinitary-claude-adopt-");
  const dir = join(root, ".claude");
  mkdirSync(dir, { mode: 0o700 });
  return { home: root, dir, env: { ...ENV, HOME: root } };
}

function bridge(): AuthInteractionBridge & { notices: AuthNotice[] } {
  const notices: AuthNotice[] = [];
  return {
    notices,
    prompt: async () => "unused",
    notify: (notice) => notices.push(notice),
    openExternal: async () => {
      throw new Error("the decision must not open a browser");
    },
  };
}

function loginOf(backend: ClaudeAuthBackend, relay: AuthInteractionBridge) {
  return backend.login({
    providerId: CLAUDE_PROVIDER_ID,
    accountId: "acct_adopt",
    dir: scratchDir("infinitary-claude-adopt-vault-"),
    type: "oauth",
    bridge: relay,
  });
}

function keychain(find: HostKeychainOutcome): HostKeychain & {
  finds: HostKeychainQuery[];
  reads: number;
} {
  const found: HostKeychain & { finds: HostKeychainQuery[]; reads: number } = {
    finds: [],
    reads: 0,
    findGenericPassword: async (query) => {
      found.finds.push(query);
      return find;
    },
    readGenericPassword: async () => {
      found.reads += 1;
      return { kind: "absent" };
    },
  };
  return found;
}

/** What Claude Code leaves in its store with no login in it. */
const CLAUDE_LEFTOVERS = [
  ["only a remote-device key", { coworkRemoteDevice: { deviceId: "device-1", key: "k" } }],
  [
    "a login Claude blanked",
    { claudeAiOauth: { accessToken: "", refreshToken: "", expiresAt: 0, scopes: [] } },
  ],
] as const;

function lapsedFile(dir: string): void {
  writeFileSync(
    join(dir, ".credentials.json"),
    JSON.stringify({
      claudeAiOauth: { accessToken: "stale", expiresAt: 1, refreshTokenExpiresAt: 1 },
    }),
  );
}

function client(signedIn: boolean): { run: RunClaude; calls: string[][] } {
  const calls: string[][] = [];
  const run: RunClaude = async (args) => {
    calls.push(args);
    if (args[1] === "login") return { code: 0, stdout: "", stderr: "" };
    return {
      code: signedIn ? 0 : 1,
      stdout: JSON.stringify({ loggedIn: signedIn, authMethod: signedIn ? "claude.ai" : "none" }),
      stderr: "",
    };
  };
  return { run, calls };
}

function backendFor(
  dir: string,
  env: NodeJS.ProcessEnv,
  passwords: HostKeychain,
  run: RunClaude,
): ClaudeAuthBackend {
  return new ClaudeAuthBackend({
    run,
    available: () => true,
    keychain: passwords,
    configDir: () => dir,
    pasteCode: true,
    readStore: (configDir, options) =>
      readClaudeStore(configDir, { ...options, keychain: passwords, env }),
  });
}

describe("Claude connect on a computer that runs work adopts a usable default login", () => {
  it("asks Claude before a lookup miss and adopts a signed-in answer", async () => {
    const { dir, env } = home();
    const passwords = keychain({ kind: "absent" });
    const claude = client(true);
    const relay = bridge();

    await loginOf(backendFor(dir, env, passwords, claude.run), relay);

    expect(claude.calls.some((args) => args[1] === "login")).toBe(false);
    expect(claude.calls[0]).toEqual(["auth", "status", "--json"]);
    expect(relay.notices.map((notice) => notice.message).join(" ")).toMatch(
      /login on this computer/i,
    );
    // The miss is definite: this USER's name, then any account of the service.
    expect(passwords.finds).toEqual([
      { service: "Claude Code-credentials", account: keychainAccountName(env) },
      { service: "Claude Code-credentials" },
    ]);
    expect(passwords.reads).toBe(0);
  });

  it("adopts a present Keychain item hidden by a lapsed credential file", async () => {
    const { dir, env } = home();
    lapsedFile(dir);
    const passwords = keychain({ kind: "found" });
    const claude = client(false);
    const relay = bridge();
    const backend = backendFor(dir, env, passwords, claude.run);

    expect(await readClaudeStore(dir, { keychain: passwords, env })).toMatchObject({
      state: "present",
    });
    await loginOf(backend, relay);

    expect(claude.calls).toEqual([]);
    expect(relay.notices.map((notice) => notice.message).join(" ")).toMatch(
      /login on this computer/i,
    );
    expect(passwords.finds.every((query) => query.service === "Claude Code-credentials")).toBe(
      true,
    );
    expect(passwords.finds.every((query) => query.account === "kun")).toBe(true);
    expect(passwords.reads).toBe(2);
    const health = await backend.health({
      providerId: CLAUDE_PROVIDER_ID,
      accountId: "acct_adopt",
      dir,
    });
    expect(health.state).not.toBe("needs_reauth");
  });

  it("does not replace a login whose file cannot be read", async () => {
    const { dir, env } = home();
    writeFileSync(join(dir, ".credentials.json"), "{not json");
    expect(await readClaudeStore(dir, { keychain: keychain({ kind: "absent" }), env })).toEqual({
      state: "unreadable",
    });

    const signedIn = client(true);
    const relay = bridge();
    await loginOf(backendFor(dir, env, keychain({ kind: "absent" }), signedIn.run), relay);
    expect(signedIn.calls.some((args) => args[1] === "login")).toBe(false);
    expect(relay.notices.map((notice) => notice.message).join(" ")).toMatch(
      /login on this computer/i,
    );

    const signedOut = client(false);
    await expect(
      loginOf(backendFor(dir, env, keychain({ kind: "absent" }), signedOut.run), bridge()),
    ).rejects.toThrow(CLAUDE_LOGIN_UNREADABLE_THERE_TEXT);
    expect(signedOut.calls.some((args) => args[1] === "login")).toBe(false);
  });

  // INF-6214 reproduced the refusal on Windows 11 with Claude Code's own
  // leftovers: a sign-out keeps a remote-device key and drops the login (G),
  // and a refused renewal blanks the login's tokens in place (H). Claude
  // says it is signed out, so the add starts Claude's sign-in, which saves
  // its login beside the entries already in the file.
  for (const [shape, leftover] of CLAUDE_LEFTOVERS) {
    it(`starts Claude's sign-in over a file holding ${shape}`, async () => {
      const { dir, env } = home();
      const file = join(dir, ".credentials.json");
      writeFileSync(file, JSON.stringify(leftover));
      expect(await readClaudeStore(dir, { keychain: keychain({ kind: "absent" }), env })).toEqual({
        state: "absent",
      });

      const claude = client(false);
      const run: RunClaude = async (args, configDir, options) => {
        if (args[1] === "login") {
          writeFileSync(
            file,
            JSON.stringify({
              ...leftover,
              claudeAiOauth: { accessToken: "fresh", refreshToken: "r", expiresAt: 9e15 },
            }),
          );
        }
        return claude.run(args, configDir, options);
      };
      await loginOf(backendFor(dir, env, keychain({ kind: "absent" }), run), bridge());
      expect(claude.calls[0]).toEqual(["auth", "status", "--json"]);
      expect(claude.calls.some((args) => args[1] === "login")).toBe(true);
    });
  }

  // On a Mac, Claude Code keeps its login, and these leftovers, in the
  // Keychain item instead.
  for (const [shape, leftover] of CLAUDE_LEFTOVERS) {
    it(`starts Claude's sign-in over a Keychain item holding ${shape}`, async () => {
      const { dir, env } = home();
      let stored: object = leftover;
      let modifiedAt = "20261123090000Z";
      const passwords: HostKeychain = {
        findGenericPassword: async () => ({ kind: "found", account: env.USER, modifiedAt }),
        readGenericPassword: async () => ({ kind: "value", value: JSON.stringify(stored) }),
      };
      expect(await readClaudeStore(dir, { keychain: passwords, env })).toEqual({
        state: "absent",
      });

      const claude = client(false);
      const run: RunClaude = async (args, configDir, options) => {
        if (args[1] === "login") {
          stored = {
            ...leftover,
            claudeAiOauth: { accessToken: "fresh", refreshToken: "r", expiresAt: 9e15 },
          };
          modifiedAt = "20261123090100Z";
        }
        return claude.run(args, configDir, options);
      };
      await loginOf(backendFor(dir, env, passwords, run), bridge());
      expect(claude.calls[0]).toEqual(["auth", "status", "--json"]);
      expect(claude.calls.some((args) => args[1] === "login")).toBe(true);
      expect(await readClaudeStore(dir, { keychain: passwords, env })).toMatchObject({
        state: "present",
        auth: { accessToken: "fresh" },
      });
    });
  }

  it("treats a directory where the credential file should be as unreadable", async () => {
    const { dir, env } = home();
    mkdirSync(join(dir, ".credentials.json"));
    expect(await readClaudeStore(dir, { keychain: keychain({ kind: "absent" }), env })).toEqual({
      state: "unreadable",
    });
  });

  it("INF-2317: adopts the saved sign-in despite its passed refresh date", async () => {
    const { dir, env } = home();
    lapsedFile(dir);
    const calls: string[][] = [];
    const run: RunClaude = async (args, configDir) => {
      calls.push(args);
      if (args[1] === "login") {
        writeFileSync(
          join(configDir, ".credentials.json"),
          JSON.stringify({
            claudeAiOauth: { accessToken: "fresh", refreshTokenExpiresAt: 9e15 },
          }),
        );
        return { code: 0, stdout: "", stderr: "" };
      }
      return { code: 1, stdout: JSON.stringify({ loggedIn: false }), stderr: "" };
    };
    expect(
      await readClaudeStore(dir, { keychain: keychain({ kind: "absent" }), env }),
    ).toMatchObject({ state: "present" });

    await loginOf(backendFor(dir, env, keychain({ kind: "absent" }), run), bridge());
    expect(calls.some((args) => args[1] === "login")).toBe(false);
    expect(calls).toEqual([]);
  });

  it("INF-2319: the row's Sign in over that saved sign-in runs Claude's login, and the fresh one counts", async () => {
    // Connect adopts it (above); the row offers Sign in only once Anthropic
    // refused it, and using it once more would change nothing.
    // INF-2400: reproduce a rewrite within the file date's resolution without
    // depending on how quickly this host finishes the stand-in login.
    const { dir, env } = home();
    lapsedFile(dir);
    const file = join(dir, ".credentials.json");
    const writtenSeconds = 2000;
    utimesSync(file, writtenSeconds, writtenSeconds);
    const calls: string[][] = [];
    const run: RunClaude = async (args, configDir) => {
      calls.push(args);
      if (args[1] === "login") {
        writeFileSync(
          join(configDir, ".credentials.json"),
          JSON.stringify({
            claudeAiOauth: { accessToken: "fresh", expiresAt: 9e15, refreshTokenExpiresAt: 9e15 },
          }),
        );
        utimesSync(file, writtenSeconds, writtenSeconds);
        expect(statSync(file).mtimeMs).toBe(writtenSeconds * 1000);
        return { code: 0, stdout: "", stderr: "" };
      }
      return { code: 0, stdout: JSON.stringify({ loggedIn: true }), stderr: "" };
    };
    const relay = bridge();
    await backendFor(dir, env, keychain({ kind: "absent" }), run).login({
      providerId: CLAUDE_PROVIDER_ID,
      accountId: "acct_adopt",
      dir: scratchDir("infinitary-claude-adopt-vault-"),
      type: "oauth",
      bridge: relay,
      again: true,
    });
    expect(calls).toEqual([["auth", "login", "--claudeai"]]);
    expect(
      await readClaudeStore(dir, { keychain: keychain({ kind: "absent" }), env }),
    ).toMatchObject({ state: "present", auth: { accessToken: "fresh" } });
    expect(relay.notices.map((notice) => notice.message).join(" ")).not.toMatch(
      /login on this computer/i,
    );
  });

  // On this computer the account's Sign in runs in its own folder; on a
  // computer that runs work, in the default one.
  describe.each([false, true])(
    "INF-2400: current login evidence in the account's folder (pasteCode=%s)",
    (pasteCode) => {
      it.each([false, true])(
        "compares the actual Keychain credentials across login when its date stays equal (changed=%s)",
        async (changed) => {
          const { home: root, dir: terminal, env } = home();
          const vault = scratchDir("infinitary-claude-adopt-vault-");
          const dir = pasteCode ? terminal : join(root, ".claude-infinitary-adopt");
          if (!pasteCode) {
            mkdirSync(dir, { mode: 0o700 });
            writeFileSync(
              join(vault, "claude-folder.json"),
              JSON.stringify({ version: 1, configDir: dir }),
            );
          }
          let token = "cached-before-sign-in";
          const passwords: HostKeychain = {
            findGenericPassword: async () => ({
              kind: "found",
              account: env.USER,
              modifiedAt: "20261102190000Z",
            }),
            readGenericPassword: async (query) => {
              expect(query.interactive).not.toBe(true);
              return {
                kind: "value",
                value: JSON.stringify({ claudeAiOauth: { accessToken: token } }),
              };
            },
          };
          // A background read remembers a credential, then the vendor changes it
          // within the same modification-date tick, before Sign in takes its lease.
          await readClaudeStore(dir, { keychain: passwords, env });
          token = "current-before-sign-in";
          const calls: string[][] = [];
          const backend = new ClaudeAuthBackend({
            available: () => true,
            configDir: () => terminal,
            pasteCode,
            readStore: (configDir, options) =>
              readClaudeStore(configDir, { ...options, keychain: passwords, env }),
            run: async (args) => {
              calls.push(args);
              if (changed) token = "saved-during-sign-in";
              return { code: 0, stdout: "", stderr: "" };
            },
          });
          const pending = backend.login({
            providerId: CLAUDE_PROVIDER_ID,
            accountId: "acct_adopt",
            dir: vault,
            type: "oauth",
            bridge: bridge(),
            again: true,
          });
          if (changed) await pending;
          else
            await expect(pending).rejects.toThrow(
              pasteCode ? CLAUDE_LOGIN_UNFINISHED_THERE_TEXT : CLAUDE_LOGIN_UNFINISHED_TEXT,
            );
          expect(calls).toEqual([["auth", "login", "--claudeai"]]);
          expect(await readClaudeStore(dir, { keychain: passwords, env })).toMatchObject({
            state: "present",
            auth: { accessToken: token },
          });
        },
      );
    },
  );

  it("does not start a sign-in when the store becomes unreadable while it waits", async () => {
    resetStoreLeasesForTest();
    const { dir } = home();
    let release: () => void = () => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const blocker = runExclusiveStoreTask(dir, () => held);
    let unreadable = false;
    const claude = client(false);
    const backend = new ClaudeAuthBackend({
      run: claude.run,
      available: () => true,
      configDir: () => dir,
      pasteCode: true,
      readStore: async () => (unreadable ? { state: "unreadable" } : { state: "absent" }),
    });
    const pending = loginOf(backend, bridge());
    unreadable = true;
    release();
    await expect(pending).rejects.toThrow(CLAUDE_LOGIN_UNREADABLE_THERE_TEXT);
    expect(claude.calls.some((args) => args[1] === "login")).toBe(false);
    await blocker;
  });
});
