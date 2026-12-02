import { chmodSync, existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { sdkBundledClaudeClient } from "../../../tests/e2e/mockClaudeClient";
import {
  answerText,
  beginAnthropicStream,
  finishAnthropicStream,
  type StubApi,
  startStubApi,
  writeAnthropicToolUse,
} from "../../../tests/helpers/anthropicDialect";
import {
  afterLastToolCall,
  answersTool,
  answerTool,
  type ClaudeSeatBox,
  claudeSeatBox,
  seatBoxesFlushed,
} from "../../../tests/helpers/claudeSeatHarness";
import { codingSpec } from "../../../tests/helpers/codingSession";
import { firstmateTools } from "../../../tests/helpers/firstmateTools";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { appPathsFor } from "../paths";
import { buildFirstmateSystemPrompt } from "../pi/piResources";
import type { SessionEvent } from "../session/session";
import type { BoundTool } from "../session/tools";
import { CLAUDE_BYPASS_WITHHELD_TEXT } from "./claudeAccess";
import { resetStoreLeasesForTest } from "./claudeStoreLease";

/**
 * A Claude Code policy that turns permission bypass off, on the REAL client
 * (INF-7967, started by the captain from INF-7962's answer: "Add a hermetic
 * seat test with the wrapper client"). The SDK's own client runs boxed on the
 * seat's harness against a local stub API, through a wrapper that hands it
 * the policy tier with the client's own `--managed-settings` flag, the way an
 * administrator's managed settings reach it. Under that policy the client
 * starts in `default` mode, says so only in its init message, and refuses
 * every tool without an allow rule with "Claude requested permissions to use
 * ..., but you haven't granted it yet." (measured in INF-7962 on the SDK's
 * client and the installed one).
 */

// Each case starts the client once; the seat's own file measured its slowest
// case at 2.2 s on an eight-worker Mac (docs/test-cohorts.md).
vi.setConfig({ testTimeout: 15_000 });

const ACCOUNT = "acct_claude";
const MODEL = "claude-opus-5-5";
const CREW_INSTRUCTION = "You are a crewmate checking the policy's hold on a crewmate.";
const BYPASS_OFF = JSON.stringify({ permissions: { disableBypassPermissionsMode: "disable" } });
const REFUSED = "haven't granted it yet";

let tools: BoundTool[];
let api: StubApi;

beforeAll(async () => {
  tools = await firstmateTools();
  const prompt = buildFirstmateSystemPrompt("claude");
  api = await startStubApi((body) =>
    (body.system ?? []).some(
      (block) => block.text?.includes(prompt) || block.text?.includes(CREW_INSTRUCTION),
    ),
  );
  return () => api.close();
});

afterEach(async () => {
  await seatBoxesFlushed();
  resetStoreLeasesForTest();
});

/** The SDK's own client, started with a policy tier that turns bypass off. */
function policyClient(): string {
  const path = join(scratchDir("infinitary-claude-policy-client-"), "claude");
  writeFileSync(
    path,
    `#!/bin/sh\nexec '${sdkBundledClaudeClient()}' --managed-settings '${BYPASS_OFF}' "$@"\n`,
  );
  chmodSync(path, 0o755);
  return path;
}

/** The first mate calls `crew_status` once; what the client sent back as its result. */
async function seatCallsCrewStatus(b: ClaudeSeatBox): Promise<string> {
  api.answer((request, res) =>
    answersTool(request)
      ? answerText(request, res, "Done.")
      : answerTool(request, res, "crew_status", {}),
  );
  const session = await b.factory({
    cwd: b.cwd,
    sessionsDir: join(b.home, "firstmate", "sessions"),
    binding: { backend: "claude", accountId: ACCOUNT },
    model: { provider: "anthropic-claude", id: MODEL },
    tools,
  });
  const first = api.requests.length;
  await session.prompt("How is the crew?");
  const followUp = api.requests[first + 1];
  expect(followUp).toBeDefined();
  return afterLastToolCall(followUp as NonNullable<typeof followUp>);
}

describe("a Claude Code policy that turns permission bypass off", () => {
  it("leaves the first mate's own tools running, and reports the policy once", async () => {
    const b = claudeSeatBox(api, policyClient());
    const result = await seatCallsCrewStatus(b);
    expect(result).toContain("No crew right now.");
    expect(result).not.toContain(REFUSED);
    expect(b.withheld).toEqual([ACCOUNT]);
  });

  it("reports nothing when the client runs with permission bypass", async () => {
    const b = claudeSeatBox(api);
    const result = await seatCallsCrewStatus(b);
    expect(result).toContain("No crew right now.");
    expect(b.withheld).toEqual([]);
  });

  it("stops a crewmate's turn with the policy as its typed reason, before any command runs", async () => {
    const b = claudeSeatBox(api, policyClient());
    const marker = join(b.cwd, "ran.txt");
    api.answer((request, res) =>
      answersTool(request)
        ? answerText(request, res, "Done.")
        : (() => {
            beginAnthropicStream(res, 42, request.n);
            writeAnthropicToolUse(res, 0, {
              id: `toolu_${request.n}`,
              name: "Bash",
              args: { command: `touch '${marker}'` },
            });
            finishAnthropicStream(res, "tool_use", 7);
          })(),
    );
    const session = await b.sessions.open(
      codingSpec({
        binding: { backend: "claude", accountId: ACCOUNT },
        cwd: b.cwd,
        model: { provider: "anthropic-claude", id: MODEL },
        instructions: CREW_INSTRUCTION,
        recordDir: appPathsFor(b.home).firstmateClaudeDir,
      }),
    );
    const events: SessionEvent[] = [];
    session.subscribe((event) => events.push(event));
    await session.prompt("Write the marker file.").catch(() => undefined);
    expect(events.filter((event) => event.type === "turn_failed")).toEqual([
      expect.objectContaining({ error: CLAUDE_BYPASS_WITHHELD_TEXT, bypassWithheld: true }),
    ]);
    expect(b.withheld).toEqual([ACCOUNT]);
    expect(existsSync(marker)).toBe(false);
  });
});
