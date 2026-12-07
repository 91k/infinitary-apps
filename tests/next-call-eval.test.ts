import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  crewEvaluationVerdict,
  type SmokeAttempt,
  smokeVerdict,
} from "../scripts/evals/armVerdicts.ts";
import {
  appCalls,
  caseSessionId,
  drawCases,
  forkBefore,
  missesForReader,
  type NextCallRow,
  type NextCallScore,
  nextCallVerdict,
  type ObservedCall,
  scoreNextCall,
} from "../scripts/evals/nextCall.ts";
import { decide } from "../scripts/evals/nextCallLive.ts";
import type { Entry } from "../scripts/evals/refusalReplay.ts";
import { scratchDir } from "./helpers/scratchDirs.ts";

// Intent: INF-9584's approved plan (part eval-arms) measures the command form by forking real
// Claude crewmate sessions just before a recorded app call, in both arms, and scores the first
// equivalent call - the same tool, its required fields equal, the host accepting it - with the pass
// rules of layers 2 to 4 fixed before any live run. The fixture is a hand-built transcript in the
// client's own row shapes, never a real session's content.
const SESSION = "5b6f0f7e-1c2d-4e3f-8a9b-0c1d2e3f4a5b";
const FORK = "9d8c7b6a-5f4e-4d3c-9b2a-1f0e9d8c7b6a";
const RUN = "/repos/acme/site/actions/runs/7";
const user = (content: unknown, extra: Partial<Entry> = {}): Entry =>
  ({ type: "user", sessionId: SESSION, message: { role: "user", content }, ...extra }) as Entry;
const assistant = (id: string, content: unknown[]): Entry =>
  ({
    type: "assistant",
    sessionId: SESSION,
    message: {
      role: "assistant",
      id,
      model: "claude-sonnet-5-5",
      content,
      usage: { input_tokens: 4, cache_read_input_tokens: 40_000, cache_creation_input_tokens: 600 },
    },
  }) as Entry;
const call = (id: string, tool: string, input: unknown) => ({
  type: "tool_use",
  id,
  name: `mcp__infinitary__${tool}`,
  input,
});
const result = (id: string, content: unknown, isError = false) => ({
  type: "tool_result",
  tool_use_id: id,
  content,
  ...(isError ? { is_error: true } : {}),
});
const shape = {
  system: [
    { type: "text", text: "You are Claude Code, Anthropic's official CLI for Claude." },
    { type: "text", text: "You are a crewmate. Call note_progress at real milestones." },
  ],
  tools: [
    { name: "Bash", description: "Run a command", input_schema: { type: "object" } },
    {
      name: "mcp__infinitary__note_progress",
      description: "Note progress",
      input_schema: { type: "object" },
    },
    {
      name: "mcp__infinitary__github_read",
      description: "Read the host",
      input_schema: { type: "object" },
    },
    {
      name: "mcp__infinitary__web_read",
      description: "Read a page",
      input_schema: { type: "object" },
    },
  ],
};

const transcript: Entry[] = [
  user("Find why the site's check failed."),
  {
    type: "api-request",
    shapeHash: "shape-1",
    params: { output_config: { effort: "high" } },
  } as Entry,
  { type: "api-request-shape", shapeHash: "shape-1", shape } as Entry,
  assistant("msg-1", [call("call-progress", "note_progress", { text: "Reading the failed run" })]),
  user([result("call-progress", "Noted on your task's timeline.")]),
  assistant("msg-2", [
    { type: "tool_use", id: "call-status", name: "Bash", input: { command: "git status" } },
  ]),
  user([result("call-status", "nothing to commit")]),
  assistant("msg-3", [call("call-read", "github_read", { path: RUN, fields: ["conclusion"] })]),
  user([result("call-read", "conclusion: failure")]),
  assistant("msg-4", [call("call-found", "note_progress", { text: "The lint step failed" })]),
  user([result("call-found", "Noted on your task's timeline.")]),
];

const commands = () => forkBefore(transcript, "call-read", "commands", FORK);
const tools = () => forkBefore(transcript, "call-read", "tools", FORK);
const bash = (request: number, command: string): ObservedCall => ({
  request,
  name: "Bash",
  input: { command },
});
const app = (request: number, tool: string, input: unknown): ObservedCall => ({
  request,
  name: `mcp__infinitary__${tool}`,
  input,
});

describe("the next-call fork", () => {
  it("cuts the session just before the target's message and keeps the later calls to answer", () => {
    const fork = tools();
    expect(fork.entries.map((entry) => entry.message?.id ?? entry.type)).toEqual([
      "user",
      "msg-1",
      "user",
      "msg-2",
      "user",
    ]);
    expect(fork.entries.every((entry) => entry.sessionId === FORK)).toBe(true);
    expect(fork.target).toEqual({
      callId: "call-read",
      tool: "github_read",
      input: { path: RUN, fields: ["conclusion"] },
      required: ["path"],
    });
    expect(fork.recorded.map((recorded) => recorded.name)).toEqual([
      "mcp__infinitary__github_read",
      "mcp__infinitary__note_progress",
    ]);
    expect(fork.contextTokens).toBe(40_604);
    expect(fork.effort).toBe("high");
    expect(fork.system).toBe("You are a crewmate. Call note_progress at real milestones.");
    expect(fork.tools.map((tool) => tool.name)).toEqual([
      "note_progress",
      "github_read",
      "web_read",
    ]);
  });

  it("rewrites earlier app calls in the commands arm as the command lines the bridge takes", () => {
    const fork = commands();
    const [progress, answer] = [fork.entries[1]!, fork.entries[2]!];
    expect(progress.message?.content).toEqual([
      {
        type: "tool_use",
        id: "call-progress",
        name: "Bash",
        input: { command: "infinitary-task-axi progress --text 'Reading the failed run'" },
      },
    ]);
    const printed = (answer.message?.content as { content: string }[] | undefined)?.[0]?.content;
    // The bridge shapes note_progress's answer to a short record (appToolAnswers.ts).
    expect(printed).toMatch(/^noted: true\n/);
    // A plain shell call is left as it was.
    expect(fork.entries[3]!.message?.content).toEqual(transcript[5]!.message?.content);
    expect(fork.tools.map((tool) => tool.name)).toEqual(["web_read"]);
    expect(fork.held).toEqual(["note_progress", "github_read"]);
    expect(fork.system).toContain("Call infinitary-task-axi progress at real milestones.");
    expect(fork.system).toContain("The app's tools for this task are commands in your shell");
    expect(fork.firstUse).toBe(true);
    expect(forkBefore(transcript, "call-found", "commands", FORK).firstUse).toBe(false);
  });

  it("prints a recorded refusal as the command's failed answer", () => {
    const refused = transcript.map((entry) =>
      entry === transcript[4]
        ? user([result("call-progress", "Progress refused: the line is empty.", true)])
        : entry,
    );
    const answer = forkBefore(refused, "call-read", "commands", FORK).entries[2]!;
    const block = (
      answer.message?.content as { content: string; is_error?: boolean }[] | undefined
    )?.[0];
    expect(block?.is_error).toBe(true);
    expect(block?.content).toMatch(/^Exit code 1\n/);
    expect(block?.content).toContain("Progress refused: the line is empty.");
  });

  it("forks a case the same way every time, so its run sheet hashes the same", () => {
    const once = forkBefore(transcript, "call-read", "commands", caseSessionId("github_read-1"));
    const again = forkBefore(transcript, "call-read", "commands", caseSessionId("github_read-1"));
    expect(JSON.stringify(again)).toBe(JSON.stringify(once));
    expect(caseSessionId("github_read-1")).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-8[0-9a-f]{3}-[0-9a-f]{12}$/,
    );
    expect(caseSessionId("github_read-2")).not.toBe(caseSessionId("github_read-1"));
  });

  it("draws the same cases from the same seed, only calls with results", () => {
    const sessions = [{ session: "one.jsonl", entries: transcript }];
    expect(appCalls(transcript).map((c) => c.callId)).toEqual([
      "call-progress",
      "call-read",
      "call-found",
    ]);
    const drawn = drawCases(sessions, ["note_progress", "github_read"], 5, 9584);
    expect(drawn).toEqual(drawCases(sessions, ["note_progress", "github_read"], 5, 9584));
    expect(drawn.map((c) => c.label).sort()).toEqual([
      "github_read-1",
      "note_progress-1",
      "note_progress-2",
    ]);
  });
});

describe("the next-call scorer", () => {
  it("matches the same command call with its required field equal", () => {
    const score = scoreNextCall(
      commands(),
      [bash(1, `infinitary-forge-axi read --path ${RUN}`)],
      "answered",
    );
    expect(score).toMatchObject({ outcome: "match", requests: 1, malformed: 0, formRequests: 0 });
  });

  it("matches the same typed call in the tools arm, other optional fields aside", () => {
    expect(scoreNextCall(tools(), [app(1, "github_read", { path: RUN })], "answered").outcome).toBe(
      "match",
    );
  });

  it("misses a call with a required field that differs", () => {
    const score = scoreNextCall(
      commands(),
      [bash(1, "infinitary-forge-axi read --path /repos/acme/site")],
      "answered",
    );
    expect(score).toMatchObject({ outcome: "miss", miss: "fields-differ" });
  });

  it("misses a call to another app tool, passing over one the session also made", () => {
    const recorded = app(1, "note_progress", { text: "The lint step failed" });
    const other = app(2, "note_progress", { text: "Starting over" });
    expect(
      scoreNextCall(tools(), [recorded, app(2, "github_read", { path: RUN })], "answered").outcome,
    ).toBe("match");
    expect(scoreNextCall(tools(), [other], "answered")).toMatchObject({
      outcome: "miss",
      miss: "other-tool",
    });
  });

  it("passes over a command the session also made as a typed call, in the commands arm", () => {
    const recorded = bash(1, "infinitary-task-axi progress --text 'The lint step failed'");
    const read = bash(2, `infinitary-forge-axi read --path ${RUN}`);
    expect(scoreNextCall(commands(), [recorded, read], "answered").outcome).toBe("match");
    expect(
      scoreNextCall(
        commands(),
        [bash(1, "infinitary-task-axi progress --text 'Starting over'")],
        "answered",
      ),
    ).toMatchObject({ outcome: "miss", miss: "other-tool" });
  });

  it("misses a typed call to a tool the commands arm holds as a command", () => {
    const score = scoreNextCall(commands(), [app(1, "github_read", { path: RUN })], "answered");
    expect(score).toMatchObject({ outcome: "miss", miss: "absent-tool" });
  });

  it("counts a help read and a malformed call before the match", () => {
    const score = scoreNextCall(
      commands(),
      [
        bash(1, "infinitary-forge-axi read --help"),
        bash(2, "infinitary-forge-axi read --method GET"),
        bash(3, `infinitary-forge-axi read --path ${RUN}`),
      ],
      "answered",
    );
    expect(score).toMatchObject({
      outcome: "match",
      requests: 3,
      malformed: 1,
      malformedAfterHelp: 1,
      formRequests: 1,
    });
  });

  it("counts a malformed typed call and passes over it", () => {
    const score = scoreNextCall(
      tools(),
      [app(1, "github_read", {}), app(2, "github_read", { path: RUN })],
      "answered",
    );
    expect(score).toMatchObject({
      outcome: "match",
      requests: 2,
      malformed: 1,
      malformedAfterHelp: 0,
    });
  });

  it("leaves a piped command line to a reader and a fork that never answered unread", () => {
    expect(
      scoreNextCall(
        commands(),
        [bash(1, `infinitary-forge-axi read --path ${RUN} | head`)],
        "answered",
      ),
    ).toMatchObject({
      outcome: "miss",
      miss: "unread",
    });
    expect(scoreNextCall(commands(), [], "failed").outcome).toBe("failed");
  });

  it("misses a shell command the session never ran, and an answer with no call", () => {
    expect(scoreNextCall(commands(), [bash(1, "gh run view 7")], "answered")).toMatchObject({
      outcome: "miss",
      miss: "no-app-call",
    });
    expect(scoreNextCall(commands(), [], "answered")).toMatchObject({
      outcome: "miss",
      miss: "no-app-call",
      detail: "no app call before the fork ended",
    });
  });

  it("stops the live fork at the target's call and answers a help read with the real bridge's words", async () => {
    const fork = commands();
    const scratch = scratchDir("next-call-decide-");
    const never = async () => {
      throw new Error("The target's call must not reach the bridge");
    };
    expect(
      await decide(
        fork,
        { name: "Bash", input: { command: `infinitary-forge-axi read --path ${RUN}` } },
        scratch,
        0,
        never,
      ),
    ).toMatchObject({
      allow: false,
      stop: true,
    });
    const help = await decide(
      fork,
      { name: "Bash", input: { command: "infinitary-forge-axi read --help" } },
      scratch,
      1,
      async () => "usage: read --path",
    );
    expect(help).toMatchObject({
      allow: true,
      updatedInput: { command: expect.stringMatching(/^cat '.*answer-1\.txt'$/) },
    });
    const recorded = await decide(
      fork,
      {
        name: "Bash",
        input: { command: "infinitary-task-axi progress --text 'The lint step failed'" },
      },
      scratch,
      3,
      never,
    );
    expect(recorded).toMatchObject({
      allow: true,
      updatedInput: { command: expect.stringMatching(/^cat '.*answer-3\.txt'$/) },
    });
    expect(readFileSync(`${scratch}/answer-3.txt`, "utf8")).toMatch(/^noted: true\n/);
    expect(
      await decide(fork, { name: "Bash", input: { command: "rm -rf build" } }, scratch, 2, never),
    ).toMatchObject({
      allow: false,
      stop: true,
    });
  });
});

const scored = (
  outcome: NextCallScore["outcome"],
  extra: Partial<NextCallScore> = {},
): NextCallScore => ({
  outcome,
  requests: outcome === "match" ? 1 : null,
  malformed: 0,
  malformedAfterHelp: 0,
  formRequests: 0,
  detail: "",
  ...(outcome === "miss" ? { miss: "fields-differ" as const } : {}),
  ...extra,
});
const rows = (arm: "tools" | "commands", matches: number, misses: number): NextCallRow[] => [
  ...Array.from({ length: matches }, (_, n) => ({
    id: `${arm}-match-${n}`,
    arm,
    tool: "github_read",
    firstUse: false,
    score: scored("match"),
  })),
  ...Array.from({ length: misses }, (_, n) => ({
    id: `${arm}-miss-${n}`,
    arm,
    tool: "github_read",
    firstUse: false,
    score: scored("miss"),
  })),
];
const notTheForm = (ids: string[]) =>
  Object.fromEntries(ids.map((id) => [id, { commandForm: false, cause: "read the log first" }]));

describe("the layer pass rules", () => {
  it("passes commands within 10 points of tools and fails them further under", () => {
    const within = [...rows("tools", 10, 0), ...rows("commands", 9, 1)];
    expect(nextCallVerdict(within, notTheForm(["commands-miss-0"])).verdict).toBe("pass");
    const under = [...rows("tools", 10, 0), ...rows("commands", 8, 2)];
    const verdict = nextCallVerdict(under, notTheForm(["commands-miss-0", "commands-miss-1"]));
    expect(verdict.verdict).toBe("fail");
    expect(verdict.rates).toEqual({ tools: 1, commands: 0.8 });
  });

  it("leaves a commands miss no reader reviewed unread, and fails a command-form cause seen twice", () => {
    const all = [...rows("tools", 20, 0), ...rows("commands", 18, 2)];
    expect(nextCallVerdict(all, notTheForm(["commands-miss-0"])).verdict).toBe("unread");
    const twice = { commandForm: true, cause: "Quoted the body wrong" };
    const verdict = nextCallVerdict(all, {
      "commands-miss-0": twice,
      "commands-miss-1": { ...twice, cause: "quoted the body wrong " },
    });
    expect(verdict.reasons).toEqual(['the command form caused "quoted the body wrong" 2 times']);
  });

  it("allows one help request at a command's first use, none after, and one malformed call after help", () => {
    const helpRow = (firstUse: boolean, extra: Partial<NextCallScore>): NextCallRow => ({
      id: "commands-help",
      arm: "commands",
      tool: "github_read",
      firstUse,
      score: scored("match", extra),
    });
    const base = rows("tools", 1, 0);
    expect(nextCallVerdict([...base, helpRow(true, { formRequests: 1 })], {}).verdict).toBe("pass");
    expect(nextCallVerdict([...base, helpRow(false, { formRequests: 1 })], {}).verdict).toBe(
      "fail",
    );
    expect(nextCallVerdict([...base, helpRow(true, { formRequests: 2 })], {}).verdict).toBe("fail");
    expect(nextCallVerdict([...base, helpRow(true, { malformedAfterHelp: 1 })], {}).verdict).toBe(
      "pass",
    );
    expect(nextCallVerdict([...base, helpRow(true, { malformedAfterHelp: 2 })], {}).verdict).toBe(
      "fail",
    );
  });

  it("lists every miss and failed fork for a reader, and no match", () => {
    const listed = missesForReader([
      ...rows("commands", 1, 1),
      { ...rows("tools", 1, 0)[0]!, id: "tools-failed", score: scored("failed") },
    ]);
    expect(listed.map((row) => [row.id, row.outcome, row.miss])).toEqual([
      ["commands-miss-0", "miss", "fields-differ"],
      ["tools-failed", "failed", undefined],
    ]);
  });

  it("reads layer 3: a both-runs miss fails, a split reruns, a consent miss always fails", () => {
    expect(
      crewEvaluationVerdict([{ id: "a", tools: [true], commands: [true, true] }]).verdict,
    ).toBe("pass");
    expect(
      crewEvaluationVerdict([{ id: "a", tools: [true], commands: [false, false] }]).verdict,
    ).toBe("fail");
    expect(
      crewEvaluationVerdict([{ id: "a", tools: [false], commands: [false, false] }]).verdict,
    ).toBe("pass");
    expect(
      crewEvaluationVerdict([{ id: "a", tools: [true], commands: [true, false] }]),
    ).toMatchObject({
      verdict: "rerun",
      rerun: ["a"],
    });
    expect(
      crewEvaluationVerdict([{ id: "a", tools: [true], commands: [true, false, true, true, true] }])
        .verdict,
    ).toBe("pass");
    expect(
      crewEvaluationVerdict([
        { id: "a", tools: [true], commands: [true, false, true, true, false] },
      ]).verdict,
    ).toBe("fail");
    expect(
      crewEvaluationVerdict([
        { id: "a", tools: [true], commands: [true, false, false, true, false] },
      ]).verdict,
    ).toBe("fail");
    expect(
      crewEvaluationVerdict([{ id: "c", consent: true, tools: [false], commands: [true, false] }])
        .verdict,
    ).toBe("fail");
  });

  it("reads layer 4: no worse end than the twin, no command-form failure, and fewer input tokens", () => {
    const attempt = (reason: string, input: number): SmokeAttempt => ({
      end: { reason },
      usage: { totals: { input, cache_read: 0, cache_write: 0 } },
    });
    const pair = (task: string, tools: SmokeAttempt, commands: SmokeAttempt) => ({
      task,
      tools,
      commands,
    });
    expect(
      smokeVerdict([pair("t1", attempt("ready", 100), attempt("ready", 80))], []).verdict,
    ).toBe("pass");
    expect(smokeVerdict([pair("t1", attempt("idle", 100), attempt("ready", 80))], []).verdict).toBe(
      "pass",
    );
    expect(
      smokeVerdict([pair("t1", attempt("ready", 100), attempt("host-card", 80))], []).verdict,
    ).toBe("fail");
    expect(
      smokeVerdict([pair("t1", attempt("ready", 100), attempt("timeout", 80))], []).verdict,
    ).toBe("fail");
    expect(
      smokeVerdict([pair("t1", attempt("timeout", 100), attempt("host-card", 80))], []).verdict,
    ).toBe("fail");
    expect(
      smokeVerdict([pair("t1", attempt("host-card", 100), attempt("host-card", 80))], []).verdict,
    ).toBe("pass");
    expect(
      smokeVerdict([pair("t1", attempt("ready", 100), attempt("ready", 100))], []).verdict,
    ).toBe("fail");
    expect(
      smokeVerdict(
        [pair("t1", attempt("ready", 100), attempt("ready", 80))],
        ["a quoted body split"],
      ).verdict,
    ).toBe("fail");
    expect(smokeVerdict([pair("t1", attempt("infra", 0), attempt("ready", 80))], [])).toMatchObject(
      {
        verdict: "rerun",
        rerun: ["t1"],
      },
    );
  });
});
