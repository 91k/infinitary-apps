import type { AccountView } from "@shared/accounts";
import { CLAUDE_PROVIDER_ID } from "@shared/providers";
import { type ComputerSignIns, signInPlace } from "@shared/signIns";
import { describe, expect, it } from "vitest";
import { projectSideAnywhere } from "../routing/projectSide";
import { PlacedAccounts } from "./placedAccounts";

/**
 * The captain's claude-seat-mix answer, keep-apart, on a computer that runs
 * work: a task starting there keeps to its project's plan side, read from
 * the account its project's most recent other task ran on, here or there.
 */

const NOW = Date.parse("2026-12-03T12:00:00Z");
const OPUS = { provider: CLAUDE_PROVIDER_ID, id: "claude-opus-5-5" };

function claude(id: string, planSide: "work" | "personal"): AccountView {
  return {
    id,
    providerId: CLAUDE_PROVIDER_ID,
    kind: "subscription_oauth",
    label: `${id}@example.com`,
    enabled: true,
    connected: true,
    pinned: false,
    createdAt: 1,
    claudeLogin: "own-folder",
    planSide,
  };
}

function reading(accountId: string, percentRemaining: number) {
  return {
    provider: "claude",
    label: "Claude",
    accountId,
    status: "ok" as const,
    stale: false,
    windows: [
      {
        id: "five_hour",
        label: "5h",
        percentRemaining,
        resetsAtMs: NOW + 3_600_000,
        windowSeconds: 5 * 3600,
      },
    ],
  };
}

// The work seat has less room there than the personal plan.
const MINI: ComputerSignIns = {
  providers: [],
  accounts: [claude("seat", "work"), claude("max", "personal")],
  quota: {
    generatedAt: new Date(NOW).toISOString(),
    fetchedAt: NOW,
    providers: [reading("seat", 20), reading("max", 90)],
  },
  served: [
    { accountId: "seat", models: [OPUS] },
    { accountId: "max", models: [OPUS] },
  ],
};

type Row = {
  id: string;
  projectId: string;
  accountId: string | null;
  deviceId: string | null;
  createdAt: number;
  startedAt: number | null;
};

function world(rows: Row[], here: Record<string, "work" | "personal">) {
  const side = projectSideAnywhere(
    {
      get: (id) => rows.find((row) => row.id === id),
      ranInProject: (projectId) => rows.filter((row) => row.projectId === projectId),
      onChange: () => () => {},
    },
    (task) =>
      task.deviceId
        ? MINI.accounts.find((row) => row.id === "seat")?.planSide
        : task.accountId
          ? here[task.accountId]
          : undefined,
  );
  return new PlacedAccounts({
    signIns: async () => MINI,
    catalogModels: () => [{ ...OPUS, name: "Claude Opus 5.5" }],
    placeOf: () => signInPlace({ name: "Mac mini", onThisMac: false }),
    projectSide: side,
    now: () => NOW,
  });
}

const task = (id: string, extra: Partial<Row> = {}): Row => ({
  id,
  projectId: "site",
  accountId: null,
  deviceId: null,
  createdAt: 1,
  startedAt: null,
  ...extra,
});

describe("a task starting on a computer keeps to its project's plan side", () => {
  it("binds the work seat there when the project's last task ran on a work seat here", async () => {
    const accounts = world(
      [task("new"), task("before", { accountId: "acct_seat", startedAt: 5 })],
      { acct_seat: "work" },
    );
    const pool = await accounts.served("mac-mini", false, "new");
    expect(pool.modelAccounts?.get("anthropic-claude/claude-opus-5-5")).toBe("seat");
    // With no task named, the account with the most room there ranks first.
    const any = await accounts.served("mac-mini");
    expect(any.modelAccounts?.get("anthropic-claude/claude-opus-5-5")).toBe("max");
  });

  it("reads the project's newest other task, which may have run on the computer", async () => {
    const accounts = world(
      [
        task("new"),
        task("older", { accountId: "acct_max", startedAt: 5 }),
        task("newer", { deviceId: "mac-mini", startedAt: 9 }),
      ],
      { acct_max: "personal" },
    );
    const pool = await accounts.served("mac-mini", false, "new");
    expect(pool.modelAccounts?.get("anthropic-claude/claude-opus-5-5")).toBe("seat");
  });

  it("ranks by room alone for a project whose tasks never ran on an account with a known side", async () => {
    const accounts = world([task("new"), task("other", { accountId: "acct_key" })], {});
    const pool = await accounts.served("mac-mini", false, "new");
    expect(pool.modelAccounts?.get("anthropic-claude/claude-opus-5-5")).toBe("max");
  });
});
