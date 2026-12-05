import type { AccountView } from "@shared/accounts";
import { CLAUDE_PROVIDER_ID } from "@shared/providers";
import { type ComputerSignIns, signInPlace } from "@shared/signIns";
import { describe, expect, it, vi } from "vitest";
import { computerSelectors } from "../../../tests/helpers/accountSelectors";
import { freshDatabase } from "../../../tests/helpers/database";
import { AccountSelectors, SelectionMarks } from "../computers/accountChoice";
import { type ProjectTasks, projectSides, type RunAccount } from "../routing/projectSide";
import { seedTask } from "../tasks/seedTask";
import { TaskService } from "../tasks/taskService";
import { accountKey, PlacedAccounts } from "./placedAccounts";

/**
 * The captain's claude-seat-mix answer, keep-apart, on a computer that runs
 * work: a task starting there keeps to its project's plan side, read from
 * the account its project's most recent other task ran on, here or there,
 * and otherwise to the side picked most recently there, by the rule this
 * Mac's own accounts keep (INF-8661 part 3).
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

function world(record: Row[] | ProjectTasks, here: Record<string, "work" | "personal">) {
  const tasks: ProjectTasks = Array.isArray(record)
    ? {
        get: (id) => record.find((row) => row.id === id),
        ranInProject: (projectId) => record.filter((row) => row.projectId === projectId),
        onChange: () => () => {},
      }
    : record;
  const side = projectSides(tasks, (run): RunAccount | undefined =>
    run.deviceId
      ? {
          account: accountKey(run.deviceId, "seat"),
          providerId: CLAUDE_PROVIDER_ID,
          side: "work",
        }
      : run.accountId
        ? { account: run.accountId, providerId: CLAUDE_PROVIDER_ID, side: here[run.accountId] }
        : undefined,
  );
  const home = computerSelectors(() => MINI, { now: () => NOW }).at(null);
  const marks = new SelectionMarks(() => NOW);
  const selectors = new AccountSelectors({
    home,
    said: () => MINI,
    projectSide: side,
    decisions: { recordAccount: () => 0, latestRouting: () => undefined },
    marks,
    crossings: new Map(),
    now: () => NOW,
  });
  const accounts = new PlacedAccounts({
    signIns: async () => MINI,
    catalogModels: () => [{ ...OPUS, name: "Claude Opus 5.5" }],
    placeOf: () => signInPlace({ name: "Mac mini", onThisMac: false }),
    selectors: () => selectors,
    now: () => NOW,
  });
  return { accounts, marks };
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
    const { accounts, marks } = world(
      [task("new"), task("before", { accountId: "acct_seat", startedAt: 5 })],
      { acct_seat: "work" },
    );
    marks.mark(accountKey("mac-mini", "max"));
    const pool = await accounts.served("mac-mini", false, "new");
    expect(pool.modelAccounts?.get("anthropic-claude/claude-opus-5-5")).toBe("seat");
    // With no task named, it keeps to the side picked most recently there, as this Mac does.
    const any = await accounts.served("mac-mini");
    expect(any.modelAccounts?.get("anthropic-claude/claude-opus-5-5")).toBe("max");
  });

  it("reads the project's newest other task, which may have run on the computer", async () => {
    const { accounts, marks } = world(
      [
        task("new"),
        task("older", { accountId: "acct_max", startedAt: 5 }),
        task("newer", { deviceId: "mac-mini", startedAt: 9 }),
      ],
      { acct_max: "personal" },
    );
    marks.mark(accountKey("mac-mini", "max"));
    const pool = await accounts.served("mac-mini", false, "new");
    expect(pool.modelAccounts?.get("anthropic-claude/claude-opus-5-5")).toBe("seat");
  });

  it("keeps to the side picked most recently there for a project whose tasks never ran on an account with a known side", async () => {
    const { accounts, marks } = world([task("new"), task("other", { accountId: "acct_key" })], {});
    marks.mark(accountKey("mac-mini", "max"));
    const pool = await accounts.served("mac-mini", false, "new");
    expect(pool.modelAccounts?.get("anthropic-claude/claude-opus-5-5")).toBe("max");
  });

  // A start there routes and binds through this read, each after a task
  // write. An alpha's freeze record named that read listing every task; on a
  // 7,847-task record each read took about 150 ms of the main thread's
  // processor time.
  it("reads the side from the starting task's project in the task record, listing no task", async () => {
    const db = freshDatabase();
    try {
      let clock = 1_000;
      const tasks = new TaskService({ db, strict: true, now: () => clock });
      tasks.projects.ensureForRepo({ id: "repo-site", name: "site" });
      tasks.projects.ensureForRepo({ id: "repo-docs", name: "docs" });
      clock = 2_000;
      seedTask(tasks, {
        id: "before",
        title: "Earlier site work",
        repoId: "repo-site",
        accountId: "acct_seat",
        status: "running",
      });
      // Newer work in another project ran on the personal plan.
      clock = 3_000;
      seedTask(tasks, {
        id: "elsewhere",
        title: "Docs work",
        repoId: "repo-docs",
        accountId: "acct_max",
        status: "running",
      });
      clock = 4_000;
      seedTask(tasks, { id: "new", title: "New site work", repoId: "repo-site", status: "queued" });
      const list = vi.spyOn(tasks, "list");
      const { accounts, marks } = world(tasks, { acct_seat: "work", acct_max: "personal" });
      marks.mark(accountKey("mac-mini", "max"));
      tasks.refreshPresentation(["new"]);
      const pool = await accounts.served("mac-mini", false, "new");
      expect(pool.modelAccounts?.get("anthropic-claude/claude-opus-5-5")).toBe("seat");
      expect(list).not.toHaveBeenCalled();
    } finally {
      db.close();
    }
  });
});
