import type { AccountView } from "@shared/accounts";
import type { ComputerSignIns } from "@shared/signIns";
import { afterEach, describe, expect, it } from "vitest";
import { computerSelectors } from "../../../tests/helpers/accountSelectors";
import { freshDatabase } from "../../../tests/helpers/database";
import { DeviceSignIns } from "../devices/deviceSignIns";
import { seedTask } from "../tasks/seedTask";
import { TaskService } from "../tasks/taskService";

/**
 * From the main-thread stalls the freeze recorder caught as resumed tasks
 * opened: a resume on a computer that runs work asks that computer's
 * selector whether the account the task ran on still serves, and each of
 * its account lookups read the computer's last report anew, narrowing it
 * against the kept models in settings each time. A resume narrows each
 * report once per run of its reads, however many accounts the computer holds.
 */

const NOW = Date.parse("2026-12-03T12:00:00Z");
const MINI = {
  id: "6f1c2a1e-5b7d-4c55-9a43-1f0e2d3c4b5a",
  name: "Mac mini",
  kind: "work" as const,
};
const CLAUDE_MODEL = { provider: "anthropic-claude", id: "claude-opus-5-5" };
const CODEX_MODELS = ["gpt-6.1-sol", "gpt-6.0-sol"].map((id) => ({ provider: "openai-codex", id }));
const CLAUDE_IDS = ["max", "pro", "team", "seat", "spare", "lab"];

function account(id: string, providerId: string): AccountView {
  return {
    id,
    providerId,
    kind: "subscription_oauth",
    label: `${id}@example.com`,
    enabled: true,
    connected: true,
    pinned: false,
    createdAt: 1,
    ...(providerId === CLAUDE_MODEL.provider ? { claudeLogin: "own-folder" as const } : {}),
  };
}

/** What the Mac mini says: six Claude accounts with room, and a Codex account whose own list this Mac narrows. */
function miniSays(): ComputerSignIns {
  const claude = CLAUDE_IDS.map((id) => account(id, CLAUDE_MODEL.provider));
  return {
    providers: [],
    accounts: [...claude, account("codex", "openai-codex")],
    served: [
      ...claude.map((row) => ({ accountId: row.id, models: [CLAUDE_MODEL] })),
      { accountId: "codex", models: CODEX_MODELS, accountList: ["gpt-6.1-sol"] },
    ],
    quota: {
      generatedAt: new Date(NOW).toISOString(),
      fetchedAt: NOW,
      providers: CLAUDE_IDS.map((accountId, i) => ({
        provider: "claude" as const,
        label: "Claude",
        accountId,
        status: "ok" as const,
        stale: false,
        windows: [{ id: "five_hour", label: "5h", percentRemaining: 30 + i * 10 }],
      })),
    },
  };
}

let close = () => {};
afterEach(() => close());

/** A started task on the Mac mini, last routed to Claude there, as the home composes its selectors. */
function world() {
  const db = freshDatabase();
  const narrowings = { count: 0 };
  const signIns = new DeviceSignIns({
    devices: () => [{ ...MINI, pairedAt: 1 } as never],
    work: {
      ask: async () => {
        throw new Error("a resume reads what the Mac mini last said");
      },
      onWorkDevice: () => () => {},
      inReach: () => true,
      version: () => undefined,
    },
    protectedIds: () => {
      narrowings.count += 1;
      return ["gpt-6.1-sol"];
    },
    emit: () => {},
    broadcastEvent: () => {},
  });
  signIns.changed(MINI.id, miniSays());
  // As the home composes the task projection's facts, the computers' sign-ins among them.
  const tasks = new TaskService({
    db,
    strict: true,
    now: () => NOW,
    readFacts: (read) => signIns.readProjection(read),
  });
  seedTask(tasks, { id: "t1", title: "Fix the importer", status: "running", deviceId: MINI.id });
  const selectors = computerSelectors((deviceId) => signIns.lastSaid(deviceId), {
    now: () => NOW,
    projectOf: (taskId) => tasks.get(taskId)?.projectId ?? null,
    decisions: {
      recordAccount: () => 0,
      latestRouting: () => ({ provider: CLAUDE_MODEL.provider, model: CLAUDE_MODEL.id }) as never,
    },
    readFacts: (read) => tasks.readProjection(read),
  });
  close = () => {
    signIns.dispose();
    db.close();
  };
  narrowings.count = 0;
  return { there: selectors.at(MINI.id), narrowings };
}

describe("a resume on a computer that runs work", () => {
  it("narrows the computer's sign-ins once to keep the account the task ran on", async () => {
    const { there, narrowings } = world();
    const resumed = await there.reselectForResume("t1", "pro", CLAUDE_MODEL);
    expect(resumed).toEqual({ accountId: "pro", changed: false });
    expect(narrowings.count).toBe(1);
  });

  it("narrows them once for each run of reads when it picks another account there", async () => {
    const { there, narrowings } = world();
    // The account the task ran on is no longer there: the resume binds the rule's pick.
    const resumed = await there.reselectForResume("t1", "gone", CLAUDE_MODEL);
    expect(resumed).toMatchObject({ accountId: "lab", changed: true });
    // The keep check, then the pick.
    expect(narrowings.count).toBe(2);
    // The pick's record, once the resumed conversation is accepted.
    resumed.record?.();
    expect(narrowings.count).toBe(3);
  });
});
