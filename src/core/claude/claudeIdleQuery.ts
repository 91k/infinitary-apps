import { spawn } from "node:child_process";
import type {
  Options,
  Query,
  SDKUserMessage,
  SpawnedProcess,
  SpawnOptions,
} from "@anthropic-ai/claude-agent-sdk";
import { CLAUDE_CLIENT_MISSING_TEXT } from "@shared/claudeClient";
import { atUtilityQos } from "../utilityQos";
import type { ClaudeAccessSettings } from "./claudeAccess";
import { claudeEnvFor, resolveClaudeExecutable } from "./claudeCli";

/**
 * One idle session of the installed Claude client: opened over an input
 * stream that never yields, so the client answers control requests and no
 * turn ever starts, asked one thing, and closed on every path, the time
 * limit included. The model list read and the idle sign-in renewal both use
 * it (`claudeModelCatalog.ts`, `claudeUsageRead.ts`).
 *
 * It runs under the production credential boundary: the installed
 * executable (or INFINITARY_CLAUDE_CLI), the account's own folder named in
 * CLAUDE_CONFIG_DIR (or, with none given, the machine's default login with
 * it unset), no ambient key, none of the person's own Claude settings and
 * none of their connectors.
 */

export type IdleClaudeQueryFactory<Q extends Pick<Query, "close">> = (params: {
  prompt: AsyncIterable<SDKUserMessage>;
  options: Options;
}) => Q;

export type IdleClaudeQueryOptions<Q extends Pick<Query, "close">> = {
  cwd?: string;
  timeoutMs: number;
  /** What the time limit's failure says. */
  timeoutText: string;
  factory?: IdleClaudeQueryFactory<Q>;
  /** Run the client at utility QoS: background work. */
  utilityQos?: boolean;
  /** The account's own folder; absent, the machine's default login. */
  configDir?: string;
  /** The person's own token command, address and gateway headers, as a session is handed them (`claudeAccess.ts`). */
  settings?: ClaudeAccessSettings;
  /**
   * Laid over the child's environment after the credential boundary, as
   * `RunClaude`'s `env` is. Only tests set it, to box a client into scratch
   * folders.
   */
  env?: NodeJS.ProcessEnv;
};

export async function withIdleClaudeQuery<Q extends Pick<Query, "close">, T>(
  options: IdleClaudeQueryOptions<Q>,
  ask: (query: Q) => Promise<T>,
): Promise<T> {
  const executable = resolveClaudeExecutable();
  if (!options.factory && !executable) {
    throw new Error(CLAUDE_CLIENT_MISSING_TEXT);
  }
  // Loaded when first asked for: loading the library sets a process-wide
  // environment variable, which a module that only imports the Claude
  // sign-in (claudeAuth.ts, through the renewal step) must not do. The SDK's
  // own factory is typed for the whole Query; a test's narrower stand-in
  // satisfies Q alone.
  const factory =
    options.factory ??
    ((await import("@anthropic-ai/claude-agent-sdk"))
      .query as unknown as IdleClaudeQueryFactory<Q>);
  const input = idleInput();
  const query = factory({
    prompt: input,
    options: {
      cwd: options.cwd ?? process.cwd(),
      // The account's own login, or the machine's default, and nothing
      // ambient - the same boundary a crewmate session runs under (claudeCli.ts).
      env: { ...claudeEnvFor(undefined, options.configDir), ...options.env },
      // The user's own machine-wide Claude configuration is theirs: the
      // client answers as a crewmate run would see it.
      settingSources: [],
      ...(options.settings && Object.keys(options.settings).length > 0
        ? { settings: options.settings }
        : {}),
      // Only the app's own tool servers, here none: the person's
      // connectors, plugins and project `.mcp.json` never mount.
      strictMcpConfig: true,
      ...(executable ? { pathToClaudeCodeExecutable: executable } : {}),
      ...(options.utilityQos ? { spawnClaudeCodeProcess: spawnAtUtilityQos } : {}),
    },
  });
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      ask(query),
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error(options.timeoutText)), options.timeoutMs);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
    input.end();
    query.close();
  }
}

/**
 * An input stream that never yields a message, and ends the moment it is
 * released. It is what keeps an idle read free: a session opened over it can
 * answer control requests but has nothing to answer, so no turn starts and
 * no tokens are spent.
 */
function idleInput(): AsyncIterable<SDKUserMessage> & { end: () => void } {
  let finish: (() => void) | undefined;
  return {
    end: () => finish?.(),
    [Symbol.asyncIterator]: () => ({
      next: () =>
        new Promise<IteratorResult<SDKUserMessage>>((resolve) => {
          finish = () => resolve({ value: undefined as never, done: true });
        }),
    }),
  };
}

/**
 * The SDK's spawn, at utility QoS (`atUtilityQos`, the same treatment git
 * and pnpm get): a background read must never compete with the
 * character's frame. stderr is not read, so it is not piped.
 */
function spawnAtUtilityQos(options: SpawnOptions): SpawnedProcess {
  const command = atUtilityQos(options.command, options.args);
  return spawn(command.file, command.args, {
    ...(options.cwd ? { cwd: options.cwd } : {}),
    env: options.env,
    signal: options.signal,
    stdio: ["pipe", "pipe", "ignore"],
  });
}
