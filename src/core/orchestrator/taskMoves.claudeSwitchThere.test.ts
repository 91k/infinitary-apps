import * as m from "@shared/i18n/messages.generated";
import { CLAUDE_PROVIDER_ID } from "@shared/providers";
import { describe, expect, it, vi } from "vitest";
import {
  fakeCrewmate,
  fakeCrewTimersEachTest,
  intentOf,
  reboot,
  setup,
  tick,
} from "../../../tests/helpers/crewHarness";
import { PI_CONTROL_PROFILE } from "../pi/controlProfile";
import type { CrewMachines } from "../placed/crewMachines";
import type { SessionSpec } from "../session/session";
import { claudeSwitchCard } from "./hostCards";

fakeCrewTimersEachTest();

// Work on a computer that runs work whose Claude account ran out moves to
// another of that computer's own Claude accounts, on the same model,
// carrying the conversation: on the captain's click on the switch card, and
// by itself when the account actually runs out (INF-8296's approved plan,
// "First mate and crew", built on computers that run work at the
// captain's answer on the review of INF-8491).
async function idleOnTheMinisSpentAccount() {
  const fable = { provider: CLAUDE_PROVIDER_ID, id: "claude-fable-5-1" };
  const crewmate = fakeCrewmate({ model: fable });
  const h = setup(crewmate, { routeResult: { choice: fable, bucket: "premium", rule: "R0" } });
  const { taskId } = await h.supervisor.intake.commission({
    title: "Skill packs",
    intent: intentOf("build it on fable"),
  });
  await tick();
  crewmate.finishPrompt();
  await tick();
  await h.supervisor.disposeAll();
  h.tasks.placement.setDevice(taskId, "mac-mini");
  const boot = fakeCrewmate({ model: fable });
  const opened: SessionSpec[] = [];
  const factory = {
    backend: "claude" as const,
    controlProfile: PI_CONTROL_PROFILE,
    open: async (spec: SessionSpec) => {
      opened.push(spec);
      return boot;
    },
  };
  const row = (id: string) => ({
    id,
    providerId: CLAUDE_PROVIDER_ID,
    kind: "subscription_oauth" as const,
    label: `${id}@example.com`,
    enabled: true,
    connected: true,
    pinned: false,
    createdAt: 1,
    claudeLogin: "own-folder" as const,
  });
  const machines = {
    computers: () => [],
    folders: () => ({ work: "/Users/kun/work/wt", sessions: "/Users/kun/work/sessions" }),
    factories: () => ({ claude: factory, pi: { ...factory, backend: "pi" as const } }),
    ready: () => true,
    nameOf: () => "Kun's Mac mini",
    placeOf: () => ({ where: "on Kun's Mac mini", name: "Kun's Mac mini" }),
    served: async () => ({ accounts: new Map([[CLAUDE_PROVIDER_ID, "max"]]) }),
    signInsOf: async () => ({
      providers: [],
      quota: null,
      accounts: [
        {
          ...row("max"),
          cutOff: { class: "no_headroom", since: Date.now(), resetsAt: Date.now() + 3_600_000 },
        },
        row("pro"),
      ],
      served: [
        { accountId: "max", models: [fable] },
        { accountId: "pro", models: [fable] },
      ],
    }),
    servingAccount: () => undefined,
    // The conversation last ran on the spent account there.
    accountOf: () => "max@mac-mini",
    cutOffOf: () => undefined,
    knows: () => false,
  } as unknown as CrewMachines;
  const fresh = reboot(
    h,
    vi.fn(async () => boot),
    {
      ...(h.router ? { router: h.router as unknown as import("../routing/router").Router } : {}),
      machines,
    },
  );
  return { h, fresh, taskId, opened, fable };
}

describe("the Claude switch card's Move for work on a computer that runs work", () => {
  it("reopens an idle task there on the computer's other account, and keeps no account of this Mac's on it", async () => {
    const { h, fresh, taskId, opened, fable } = await idleOnTheMinisSpentAccount();
    fresh.cards.hostCards.raiseHostCard(
      claudeSwitchCard({
        from: { id: "max@mac-mini", label: "max@example.com" },
        to: { id: "pro@mac-mini", label: "pro@example.com" },
        tasks: ["Skill packs"],
        across: false,
        where: "on Kun's Mac mini",
      }),
    );
    await tick();
    fresh.cardActions.act("card-claude-switch-max@mac-mini", "move");
    await vi.waitFor(() =>
      expect(opened.at(-1)?.binding).toMatchObject({ backend: "claude", accountId: "pro" }),
    );
    expect(opened.at(-1)).toMatchObject({ machine: "mac-mini", model: fable });
    expect(h.tasks.get(taskId)).toMatchObject({ status: "active", accountId: null });
    expect(h.tasks.timeline(taskId).map((event) => [event.actor, event.text])).toContainEqual([
      "captain",
      m.crewmateClaudeSwitched({ account: "pro@example.com" }),
    ]);
    await fresh.disposeAll();
  });
});

describe("the move by itself of work on a spent Claude account on a computer that runs work", () => {
  it("reopens the conversation on the computer's other account and names the run-out on the task's timeline", async () => {
    const { h, fresh, taskId, opened, fable } = await idleOnTheMinisSpentAccount();
    const moved = await fresh.moves.switchAccount(taskId, "pro@mac-mini", {
      fromLabel: "max@example.com",
    });
    expect(moved.ok).toBe(true);
    expect(opened.at(-1)?.binding).toMatchObject({ backend: "claude", accountId: "pro" });
    expect(opened.at(-1)).toMatchObject({ machine: "mac-mini", model: fable });
    expect(h.tasks.get(taskId)).toMatchObject({ status: "active", accountId: null });
    expect(h.tasks.timeline(taskId).map((event) => [event.actor, event.text])).toContainEqual([
      "host",
      m.crewmateClaudeRanOutMoved({ from: "max@example.com", account: "pro@example.com" }),
    ]);
    await fresh.disposeAll();
  });
});
