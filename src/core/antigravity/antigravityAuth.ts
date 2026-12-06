import { type ChildProcess, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  ANTIGRAVITY_PROVIDER_ID,
  antigravityChipInstallNote,
  antigravityMissingText,
} from "@shared/antigravity";
import { CLIENT_MISSING } from "@shared/claudeClient";
import * as m from "@shared/i18n/messages.generated";
import {
  type AccountBackend,
  type AccountBinding,
  type AccountLoginRequest,
  type AccountRef,
  type AccountStatus,
  type LogoutOutcome,
  statusFromHealth,
} from "../accounts/accountBackend";
import type { CredentialHealth, RenewalOutcome } from "../accounts/credentialHealth";
import { hostEnv } from "../hostEnv";
import { isOfferedAntigravityModel, type OfferedModel } from "./acpReading";
import { resolveAgyExecutable } from "./agyExecutable";
import { checkSignIn } from "./antigravitySignInCheck";
import { usageEnv } from "./antigravityUsage";

/**
 * The account backend for a Google AI plan run through the Antigravity
 * program the person installed (INF-3776, the captain's approved plan;
 * docs/antigravity-client.md). The program holds the person's Google
 * sign-in and is the only thing that reads it: signing in runs the
 * program's own `agy acp --login`, and Infinitary never reads, copies or
 * refreshes what it saves, never calls Google itself and never switches the
 * program's sign-in.
 *
 * The program keeps one sign-in for the whole user, so the vault keeps one
 * account for it (`MACHINE_LOGINS`). A sign-in first asks the program
 * whether it is signed in already (`checkSignIn`, INF-8539's approved plan)
 * and uses that sign-in when a session opens; only "Sign in with another
 * Google account" skips the check. The background offer check
 * (`checkOffers`) runs the same exchange to read the models and tier, but
 * never judges the sign-in: a session that meets the protocol's sign-in
 * error records the typed `signed_out` cut-off, which withholds the account
 * until the row's Sign in checks again (docs/quota.md, "Typed cut-offs").
 */

/** How long the program's own sign-in may take, a browser page included. */
const LOGIN_TIMEOUT_MS = 5 * 60 * 1000;

/** The sign-in's words, read when said so they speak the current language. */
export const ANTIGRAVITY_LOGIN_WORDS = {
  get opening() {
    return m.accountsAntigravityLoginOpening();
  },
  get finish() {
    return m.accountsAntigravityLoginFinish();
  },
  get code() {
    return m.accountsAntigravityLoginCode();
  },
  get codePlaceholder() {
    return m.accountsAntigravityLoginCodePlaceholder();
  },
  get unfinished() {
    return m.accountsAntigravityLoginUnfinished();
  },
  get timedOut() {
    return m.accountsAntigravityLoginTimedOut();
  },
  get keyRefused() {
    return m.accountsAntigravityLoginKeyRefused();
  },
  get checking() {
    return m.accountsAntigravityLoginChecking();
  },
};

/**
 * How the backend starts the program: the command and any leading
 * arguments, to which the sign-in adds `acp --login` and the check `acp
 * --gemini-dir <folder>`. A stand-in replaces it in tests.
 */
export type AgyProgram = (
  env: NodeJS.ProcessEnv,
) => { command: string; args: string[] } | undefined;

export const defaultAgyProgram: AgyProgram = (env) => {
  const command = resolveAgyExecutable(env);
  return command ? { command, args: [] } : undefined;
};

/** The file in an account's folder that names the plan tier the check last read. */
const TIER_FILE = "antigravity-tier.json";

/** The folder inside an account's folder the background offer check runs the program in. */
const OFFER_CHECK_FOLDER = "offer-check";

/**
 * What one background offer check found (`checkOffers`): the models and
 * tier of the session it opened, why it did not run, or why its answer
 * changes nothing: the program opened no session, or the session it opened
 * offered no Gemini model (`no-gemini`).
 */
export type OfferCheck =
  | { outcome: "opened"; offered: OfferedModel[]; tierChanged: boolean }
  | { outcome: "skipped"; why: "missing" | "signing-in" }
  | { outcome: "failed"; why: "signed-out" | "timed-out" | "stopped" | "other" | "no-gemini" };

export type AntigravityAuthBackendOptions = {
  /** Where the program is; the installed `agy` by default. */
  program?: AgyProgram;
  /** The environment the program runs in; the host's by default. */
  env?: () => NodeJS.ProcessEnv;
  loginTimeoutMs?: number;
  /** How long the sign-in check may take (`SIGN_IN_CHECK_MS` by default). */
  checkTimeoutMs?: number;
  /** This app's version, which the check names itself with. */
  clientVersion?: string;
  /** Hears the models a check's opened session offered, as each session's are heard. */
  onOffered?: (accountId: string, models: readonly OfferedModel[]) => void;
};

export class AntigravityAuthBackend implements AccountBackend {
  readonly id = "antigravity" as const;
  private readonly program: AgyProgram;
  private readonly env: () => NodeJS.ProcessEnv;
  private readonly loginTimeoutMs: number;
  /** Sign-ins running now: a background check waits for none and starts during none. */
  private signingIn = 0;

  constructor(private readonly options: AntigravityAuthBackendOptions = {}) {
    this.program = options.program ?? defaultAgyProgram;
    this.env = options.env ?? (() => hostEnv());
    this.loginTimeoutMs = options.loginTimeoutMs ?? LOGIN_TIMEOUT_MS;
  }

  private installed(): boolean {
    return this.program(this.env()) !== undefined;
  }

  /** A Google AI plan signs in through the program; there is no key to paste here. */
  authTypes(providerId: string): ("oauth" | "api_key")[] {
    return providerId === ANTIGRAVITY_PROVIDER_ID && this.installed() ? ["oauth"] : [];
  }

  /** No program on this computer: the chip stays, disabled, and says so. */
  unavailable(): { note: string; detail: string } | undefined {
    return this.installed()
      ? undefined
      : { note: antigravityChipInstallNote(), detail: antigravityMissingText() };
  }

  /**
   * Uses the program's sign-in when it already holds one, and otherwise runs
   * the program's own sign-in. Unless the person asked to sign in with
   * another Google account (`another`), the check runs first, on this press:
   * a session it opened adds the account with no Google page and names the
   * plan tier for the row. Any other answer runs the program's sign-in.
   */
  async login(request: AccountLoginRequest): Promise<void> {
    if (request.type !== "oauth") throw new Error(ANTIGRAVITY_LOGIN_WORDS.keyRefused);
    const env = this.env();
    const program = this.program(env);
    if (!program) throw new Error(antigravityMissingText());
    this.signingIn += 1;
    try {
      if (!request.another && (await this.signedInAlready(request, env, program))) return;
      // A tier the check read before names an earlier sign-in, perhaps another account's.
      rmSync(join(request.dir, TIER_FILE), { force: true });
      await this.programLogin(request, env, program);
    } finally {
      this.signingIn -= 1;
    }
  }

  /**
   * The background offer check (INF-8664's approved plan, part 1;
   * docs/antigravity-client.md, "The model list"): the sign-in check's
   * exchange with no sign-in after it. A session it opened names the models
   * the program offers this sign-in and the plan tier, which it saves for
   * the row when the program named one beside a Gemini model. Any other
   * answer, a session offering no Gemini model included, changes nothing:
   * a background check never runs the program's own sign-in, never opens a
   * browser and never records a sign-out, since sessions and the person's
   * press stay the only judges of the sign-in. It runs in a folder of the
   * account's own and never during a sign-in; its one caller,
   * `AntigravityHome.checkOffers`, runs one check at a time.
   */
  async checkOffers(account: AccountRef): Promise<OfferCheck> {
    const env = this.env();
    const program = this.program(env);
    if (!program) return { outcome: "skipped", why: "missing" };
    if (this.signingIn > 0) return { outcome: "skipped", why: "signing-in" };
    const checked = await checkSignIn({
      program,
      env: usageEnv(env),
      folder: join(account.dir, OFFER_CHECK_FOLDER),
      clientVersion: this.options.clientVersion ?? "0.0.0",
      ...(this.options.checkTimeoutMs !== undefined ? { waitMs: this.options.checkTimeoutMs } : {}),
    });
    if (!checked.signedIn) return { outcome: "failed", why: checked.why };
    if (!checked.offered.some(isOfferedAntigravityModel))
      return { outcome: "failed", why: "no-gemini" };
    // A sign-in that began while the program answered may be another
    // Google account's, so its tier is the sign-in's to write.
    let tierChanged = false;
    if (this.signingIn === 0 && checked.tier && checked.tier !== readTier(account.dir)) {
      try {
        writeTier(account.dir, checked.tier);
        tierChanged = true;
      } catch {
        // The row keeps the tier it named; the next check writes again.
      }
    }
    return { outcome: "opened", offered: checked.offered, tierChanged };
  }

  /** Asks the program whether it is signed in; true when its session opened and was used. */
  private async signedInAlready(
    request: AccountLoginRequest,
    env: NodeJS.ProcessEnv,
    program: { command: string; args: string[] },
  ): Promise<boolean> {
    const { bridge } = request;
    const where = { providerId: request.providerId, accountId: request.accountId };
    bridge.notify({ ...where, kind: "progress", message: ANTIGRAVITY_LOGIN_WORDS.checking });
    const checked = await checkSignIn({
      program,
      env: usageEnv(env),
      folder: join(request.dir, "check"),
      clientVersion: this.options.clientVersion ?? "0.0.0",
      ...(this.options.checkTimeoutMs !== undefined ? { waitMs: this.options.checkTimeoutMs } : {}),
      ...(bridge.signal ? { signal: bridge.signal } : {}),
    });
    if (bridge.signal?.aborted) throw new Error("The sign-in was stopped.");
    if (!checked.signedIn) return false;
    writeTier(request.dir, checked.tier ?? null);
    this.options.onOffered?.(request.accountId, checked.offered);
    return true;
  }

  /**
   * Runs the program's own sign-in (`agy acp --login`). The program prints
   * Google's sign-in link and waits on its stdin for the code Google's page
   * shows after the person signs in. So the link opens in the browser and
   * goes to the sign-in's aside, and the code comes back as the answer to
   * one prompt, written to the program's stdin. The program's exit says
   * whether it signed in; stopping the sign-in stops the program.
   */
  private async programLogin(
    request: AccountLoginRequest,
    env: NodeJS.ProcessEnv,
    program: { command: string; args: string[] },
  ): Promise<void> {
    const { bridge } = request;
    const where = { providerId: request.providerId, accountId: request.accountId };
    bridge.notify({ ...where, kind: "progress", message: ANTIGRAVITY_LOGIN_WORDS.opening });
    const child = spawn(program.command, [...program.args, "acp", "--login"], {
      env,
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
    });
    let output = "";
    let asked = false;
    let timedOut = false;
    let cancelled = false;
    const stop = () => stopChild(child);
    bridge.signal?.addEventListener("abort", stop, { once: true });
    const timer = setTimeout(() => {
      timedOut = true;
      stop();
    }, this.loginTimeoutMs);
    timer.unref?.();
    // The program may exit while the code is being written; its exit says how it went.
    child.stdin?.on("error", () => {});
    const read = (chunk: Buffer) => {
      output += chunk.toString("utf8");
      if (asked) return;
      const link = signInLink(output);
      if (!link) return;
      asked = true;
      bridge.openExternal(link).catch(() => {});
      bridge.notify({
        ...where,
        kind: "auth_url",
        message: ANTIGRAVITY_LOGIN_WORDS.finish,
        url: link,
      });
      bridge
        .prompt({
          promptId: randomUUID(),
          ...where,
          kind: "manual_code",
          message: ANTIGRAVITY_LOGIN_WORDS.code,
          placeholder: ANTIGRAVITY_LOGIN_WORDS.codePlaceholder,
        })
        .then(
          (code) => {
            if (code.trim() && child.stdin?.writable) child.stdin.write(`${code.trim()}\n`);
          },
          () => {
            // The person left the code prompt: the sign-in ends here, not at the timeout.
            cancelled = true;
            stop();
          },
        );
    };
    child.stdout?.on("data", read);
    child.stderr?.on("data", read);
    const code = await new Promise<number | null>((resolve, reject) => {
      child.once("error", reject);
      child.once("close", resolve);
    }).finally(() => {
      clearTimeout(timer);
      bridge.signal?.removeEventListener("abort", stop);
    });
    if (code === 0) return;
    if (bridge.signal?.aborted || cancelled) throw new Error("The sign-in was stopped.");
    if (timedOut) throw new Error(ANTIGRAVITY_LOGIN_WORDS.timedOut);
    throw new Error(ANTIGRAVITY_LOGIN_WORDS.unfinished);
  }

  /**
   * Unbinds only. The program's sign-in is the person's own Antigravity's,
   * which their terminal and Google's own apps use too, so removing the
   * account never signs the program out.
   */
  async logout(_account: AccountRef): Promise<LogoutOutcome> {
    return { login: "kept" };
  }

  /**
   * The program on this computer, and the plan tier the last check read,
   * are the facts read here: nothing asks Google, and a sign-out is learned
   * only from a session's typed refusal. No program is a fact beside the
   * sign-in, never a sign-out.
   */
  async health(account: AccountRef): Promise<CredentialHealth> {
    if (!this.installed()) {
      return { state: "degraded", reason: CLIENT_MISSING, detail: antigravityMissingText() };
    }
    const tier = readTier(account.dir);
    return { state: "healthy", authType: "oauth", ...(tier ? { identity: { plan: tier } } : {}) };
  }

  /** The program renews its own sign-in; the app has nothing to renew. */
  async renew(): Promise<RenewalOutcome> {
    return { outcome: "unsupported" };
  }

  async status(account: AccountRef): Promise<AccountStatus> {
    return statusFromHealth(await this.health(account));
  }

  binding(_account: AccountRef): AccountBinding {
    return { via: "antigravity-login" };
  }
}

/** The plan tier the check last read into an account's folder: the program's name for it, never a Google address. */
function readTier(dir: string): string | undefined {
  try {
    const saved: unknown = JSON.parse(readFileSync(join(dir, TIER_FILE), "utf8"));
    const tier = (saved as { tier?: unknown } | null)?.tier;
    return typeof tier === "string" && tier ? tier : undefined;
  } catch {
    return undefined;
  }
}

/** Saves the plan tier a check read into an account's folder, for the row (`health`). */
function writeTier(dir: string, tier: string | null): void {
  writeFileSync(join(dir, TIER_FILE), JSON.stringify({ tier }), { mode: 0o600 });
}

/**
 * The first web link the program printed whole (followed by a space or a
 * line end, so a link split across two reads is never opened cut short)
 * that is not its own page on this computer.
 */
export function signInLink(output: string): string | undefined {
  for (const match of output.matchAll(/https:\/\/[^\s"'<>]+(?=\s)/g)) {
    try {
      const url = new URL(match[0]);
      if (url.hostname === "localhost" || url.hostname === "127.0.0.1") continue;
      return match[0];
    } catch {
      // Not a link; keep looking.
    }
  }
  return undefined;
}

function stopChild(child: ChildProcess): void {
  if (child.exitCode === null && child.signalCode === null) child.kill("SIGTERM");
}
