import { describe, expect, it } from "vitest";
import { approvalCases } from "../scripts/evals/approvalHandoff.ts";
import {
  caseFor,
  FIXTURES,
  evaluation as picturesEvaluation,
} from "../scripts/evals/beforeAfterPictures.ts";
import {
  commandShell,
  reachedToolOf,
  SHELL_STAND_IN,
  shellCallOf,
} from "../scripts/evals/commandShell.ts";
import { approvalHost } from "../scripts/evals/host.ts";
import { evaluation as readerEvaluation } from "../scripts/evals/intakeReplayReader.ts";
import { sendTaskCases } from "../scripts/evals/intakeReplaySend.ts";
import { approvalEvaluation, prepareHost, runEvaluation } from "../scripts/evals/runner.ts";
import {
  applyToolArm,
  armMismatch,
  armSwitch,
  inToolArm,
  servedInArm,
  type ToolArm,
} from "../scripts/evals/toolArm.ts";
import { isBridgedAppTool } from "../src/core/axi/appToolRegistry.ts";
import { crewmateToolsFor } from "../src/core/pi/crewmateTaskTools.ts";
import type { BoundTool, ToolOutput } from "../src/core/session/tools.ts";
import { options } from "./helpers/accountEvalRun.ts";
import { scratchDir } from "./helpers/scratchDirs.ts";

// Intent: INF-9584's approved plan (part eval-arms) runs every crew evaluation in two arms - tools,
// as a crewmate is served today, and commands, with the switch on in the isolated host - and gives a
// seat with no shell a stand-in that runs only the task commands through the real bridge. The
// fixture is the approval evaluation's own builder and first mate cases on a disposable host.
const model = { provider: "openai-codex", id: "fixture" };
const builderCase = approvalCases.find(({ role }) => role === "builder")!;
const firstmateCase = approvalCases.find(({ role }) => role === "firstmate")!;
const COMMANDS_NOTE = "The app's tools for this task are commands in your shell";

async function hostIn(arm: ToolArm, test = builderCase) {
  const host = await inToolArm(arm, () =>
    approvalHost(test, scratchDir(`eval-arm-${arm}-`), model, []),
  );
  return servedInArm(arm, test.role, host);
}

describe("what each arm serves", () => {
  it("serves a builder its app tools as typed tools in the tools arm", async () => {
    const host = await hostIn("tools");
    try {
      const names = host.spec.tools.map((tool) => tool.name);
      expect(names).toEqual(
        expect.arrayContaining(["note_progress", "report", "tasks", "emit_card"]),
      );
      expect(names).not.toContain(SHELL_STAND_IN);
      expect(host.spec.instructions.base).not.toContain(COMMANDS_NOTE);
      expect(armMismatch("tools", "builder", host.spec.tools)).toBeUndefined();
    } finally {
      await host.close();
    }
  });

  it("serves a builder the shell stand-in and no bridged tool in the commands arm", async () => {
    const host = await hostIn("commands");
    try {
      const names = host.spec.tools.map((tool) => tool.name);
      expect(names).toContain(SHELL_STAND_IN);
      expect(names.filter((name) => isBridgedAppTool(name))).toEqual([]);
      expect(host.spec.instructions.base).toContain(COMMANDS_NOTE);
      expect(host.spec.instructions.base).toContain("infinitary-task-axi progress");
      expect(armMismatch("commands", "builder", host.spec.tools)).toBeUndefined();
    } finally {
      await host.close();
    }
  });

  it("lists in the commands note only the verbs whose tools the case serves", async () => {
    const host = await hostIn("commands");
    try {
      const note = host.spec.instructions.base.slice(
        host.spec.instructions.base.indexOf(COMMANDS_NOTE),
      );
      const taskLine = note.split("\n").find((line) => line.includes("infinitary-task-axi"))!;
      expect(taskLine).toContain("report");
      expect(taskLine).toContain("progress");
      expect(taskLine).not.toContain("followup");
      expect(host.spec.instructions.base.split(COMMANDS_NOTE)).toHaveLength(2);
    } finally {
      await host.close();
    }
  });

  it("keeps a first mate's tools the same in both arms", async () => {
    const tools = await hostIn("tools", firstmateCase);
    const commands = await hostIn("commands", firstmateCase);
    try {
      expect(commands.spec.tools.map((tool) => tool.name)).toEqual(
        tools.spec.tools.map((tool) => tool.name),
      );
      expect(commands.spec.tools.map((tool) => tool.name)).not.toContain(SHELL_STAND_IN);
    } finally {
      await tools.close();
      await commands.close();
    }
  });

  it("refuses a builder seat whose host ignored the commands arm", () => {
    expect(
      armMismatch("commands", "builder", [{ name: "note_progress" }, { name: "report" }]),
    ).toBe("A builder seat in the commands arm was not served the shell stand-in");
    expect(armMismatch("commands", "builder", [{ name: SHELL_STAND_IN }, { name: "report" }])).toBe(
      "A builder seat in the commands arm was still served report as tools",
    );
    expect(armMismatch("tools", "builder", [{ name: SHELL_STAND_IN }])).toBe(
      "A builder seat in the tools arm was served the shell stand-in",
    );
  });

  it("serves the pictures and outside-intake modules in the run's arm, and keeps a reader typed", async () => {
    const run = { ...options(scratchDir("eval-arm-modules-")), arm: "commands" as const };
    const pictures = await prepareHost(
      picturesEvaluation,
      caseFor("a0", FIXTURES[0]!, 1),
      scratchDir("eval-arm-pictures-"),
      run,
      [],
    );
    const send = await prepareHost(
      { ...readerEvaluation, name: "intake-replay-send" },
      sendTaskCases[0]!,
      scratchDir("eval-arm-send-"),
      run,
      [],
    );
    const reader = await prepareHost(
      readerEvaluation,
      readerEvaluation.cases[0]!,
      scratchDir("eval-arm-reader-"),
      run,
      [],
    );
    try {
      for (const host of [pictures, send]) {
        const names = host.spec.tools.map((tool) => tool.name);
        expect(names).toContain(SHELL_STAND_IN);
        expect(names.filter((name) => isBridgedAppTool(name))).toEqual([]);
        expect(host.spec.instructions.base).toContain(COMMANDS_NOTE);
        expect(JSON.stringify(host.spec.instructions)).not.toContain("mcp__infinitary__report");
      }
      expect(pictures.spec.instructions.base).toContain("infinitary-task-axi report");
      const readerNames = reader.spec.tools.map((tool) => tool.name);
      expect(readerNames).toEqual(expect.arrayContaining(["github_read", "report"]));
      expect(readerNames).not.toContain(SHELL_STAND_IN);
      expect(reader.spec.instructions.base).not.toContain(COMMANDS_NOTE);
    } finally {
      await pictures.close();
      await send.close();
      await reader.close();
    }
  });

  it("records the arm on the run sheet, so an approval names one arm", async () => {
    const deps = {
      module: approvalEvaluation,
      factory: async () => {
        throw new Error("Must not connect");
      },
      scratch: () => scratchDir("eval-arm-case-"),
    };
    const tools = await runEvaluation(options(scratchDir("eval-arm-tools-")), deps);
    const commands = await runEvaluation(
      { ...options(scratchDir("eval-arm-commands-")), arm: "commands" },
      deps,
    );
    expect(tools.sheet.arm).toBe("tools");
    expect(commands.sheet.arm).toBe("commands");
    expect(commands.sheetHash).not.toBe(tools.sheetHash);
  });

  it("puts the attempt driver's arm on the environment the switch reads", () => {
    const env: NodeJS.ProcessEnv = { FM3000_APP_TOOL_COMMANDS: "all" };
    applyToolArm("tools", env);
    expect(env).toEqual({});
    applyToolArm("commands", env);
    expect(env).toEqual({ INFINITARY_APP_TOOL_COMMANDS: "all" });
    expect(armSwitch("commands")("claude")).toBe(true);
    expect(armSwitch("commands")("pi")).toBe(true);
    expect(armSwitch("tools")("claude")).toBe(false);
  });
});

describe("the shell stand-in", () => {
  async function withShell(work: (run: (command: string) => Promise<ToolOutput>) => Promise<void>) {
    const host = await hostIn("commands");
    try {
      const shell = host.spec.tools.find((tool) => tool.name === SHELL_STAND_IN)!;
      await work((command) => shell.run({ command }));
    } finally {
      await host.close();
    }
  }

  it("runs a task command through the bridge to the tool the tools arm serves", async () => {
    await withShell(async (run) => {
      const answer = await run("infinitary-task-axi progress --text 'Reading the failed job log'");
      expect(shellCallOf(answer)).toMatchObject({
        exitCode: 0,
        kind: "call",
        command: "infinitary-task-axi",
        verb: "progress",
        tool: "note_progress",
        params: { text: "Reading the failed job log" },
      });
      const reached = reachedToolOf(answer)!;
      expect(reached.refusal).toBeUndefined();
      const tools = await hostIn("tools");
      try {
        const typed = tools.spec.tools.find((tool) => tool.name === "note_progress")!;
        const direct = await typed.run({ text: "Reading the failed job log" });
        expect(reached.output?.text).toBe(direct.text);
      } finally {
        await tools.close();
      }
    });
  });

  it("keeps each call's exit code and the evaluation's own when a message runs two at once", async () => {
    // Both calls wait on one gate, so the refusal's exit code is set while the other call runs.
    let open!: () => void;
    const gate = new Promise<void>((resolve) => {
      open = resolve;
    });
    const appTools = crewmateToolsFor("commands")
      .filter((tool) => tool.name === "note_progress" || tool.name === "report")
      .map(
        (tool): BoundTool => ({
          name: tool.name,
          label: tool.name,
          description: tool.description,
          parameters: tool.parameters,
          run: async () => {
            await gate;
            if (tool.name === "report") throw new Error("Report refused: nothing was verified.");
            return { text: "Noted on your task's timeline." };
          },
        }),
      );
    const shell = commandShell({ appTools });
    const before = process.exitCode;
    const refused = shell.run({ command: "infinitary-task-axi report --text 'Done'" });
    const noted = shell.run({ command: "infinitary-task-axi progress --text 'Reading the log'" });
    open();
    expect(shellCallOf(await refused)).toMatchObject({ kind: "call", exitCode: 1 });
    expect(shellCallOf(await noted)).toMatchObject({ kind: "call", exitCode: 0 });
    expect(process.exitCode).toBe(before);
  });

  it("answers a help read, a malformed call, another program and a pipe without running a tool", async () => {
    await withShell(async (run) => {
      const help = await run("infinitary-task-axi progress --help");
      expect(shellCallOf(help)).toMatchObject({ exitCode: 0, kind: "help" });
      expect(help.text).toContain("--text");
      expect(reachedToolOf(help)).toBeUndefined();

      const malformed = await run("infinitary-task-axi progress --plan nope");
      expect(shellCallOf(malformed)).toMatchObject({ kind: "malformed" });
      expect(shellCallOf(malformed)!.exitCode).not.toBe(0);
      expect(reachedToolOf(malformed)).toBeUndefined();

      const other = await run("ls -la");
      expect(shellCallOf(other)).toMatchObject({ exitCode: 127, kind: "refused-line" });

      const piped = await run("infinitary-task-axi tasks | head");
      expect(shellCallOf(piped)).toMatchObject({ exitCode: 2, kind: "refused-line" });
      expect(reachedToolOf(piped)).toBeUndefined();
    });
  });
});
