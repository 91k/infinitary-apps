import type { AccountView } from "@shared/accounts";
import type { ComputerSignIns } from "@shared/signIns";
import { describe, expect, it } from "vitest";
import { actualComputerPool, keptToSide, roomThere } from "./computerPool";

/**
 * The captain's answers on the plan for more than one Claude subscription,
 * applied on a computer that runs work: claude-seat-mix "keep-apart" (work
 * moves by itself only between plans of one kind, and a card offers the
 * switch across) and claude-midtask "stay" (a spent account's work waits,
 * and a card offers the move).
 */

const NOW = Date.parse("2026-12-03T12:00:00Z");
const OPUS = { provider: "anthropic-claude", id: "claude-opus-5-5" };
const CATALOG = [{ ...OPUS, name: "Claude Opus 5.5" }];

function claude(id: string, extra: Partial<AccountView> = {}): AccountView {
  return {
    id,
    providerId: "anthropic-claude",
    kind: "subscription_oauth",
    label: `${id}@example.com`,
    enabled: true,
    connected: true,
    pinned: false,
    createdAt: 1,
    claudeLogin: "own-folder",
    ...extra,
  };
}

/** A Claude allowance reading there, with a five-hour window at `percentRemaining`. */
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

function there(accounts: AccountView[], room: Record<string, number>): ComputerSignIns {
  return {
    providers: [],
    accounts,
    quota: {
      generatedAt: new Date(NOW).toISOString(),
      fetchedAt: NOW,
      providers: Object.entries(room).map(([id, percent]) => reading(id, percent)),
    },
    served: accounts.map((account) => ({ accountId: account.id, models: [OPUS] })),
  };
}

describe("keeping a project's work to one plan side on a computer", () => {
  const seat = claude("seat", { planSide: "work" });
  const max = claude("max", { planSide: "personal" });

  it("binds the side's own account there even when the other side has more room", () => {
    const signIns = there([seat, max], { seat: 20, max: 90 });
    expect(
      actualComputerPool("Mac mini", signIns, CATALOG, NOW)?.modelAccounts.get(
        "anthropic-claude/claude-opus-5-5",
      ),
    ).toBe("max");
    const work = keptToSide(signIns, "work");
    expect(
      actualComputerPool("Mac mini", work, CATALOG, NOW)?.modelAccounts.get(
        "anthropic-claude/claude-opus-5-5",
      ),
    ).toBe("seat");
  });

  it("offers no Claude model there when only the other side's account is signed in", () => {
    const work = keptToSide(there([max], { max: 90 }), "work");
    expect(actualComputerPool("Mac mini", work, CATALOG, NOW)?.available).toEqual([]);
  });

  it("keeps an account whose row names no side, as an older computer's does", () => {
    const unsaid = claude("older");
    const work = keptToSide(there([unsaid, max], { older: 30, max: 90 }), "work");
    expect(work?.accounts.map((account) => account.id)).toEqual(["older"]);
  });
});

describe("where work waiting on a spent account there could move", () => {
  const spent = claude("max", {
    planSide: "personal",
    cutOff: { class: "no_headroom", since: NOW - 60_000, resetsAt: NOW + 3_600_000 },
  });

  it("offers another account of the same side there before the other side's", () => {
    const signIns = there(
      [spent, claude("seat", { planSide: "work" }), claude("pro", { planSide: "personal" })],
      { max: 0, seat: 95, pro: 40 },
    );
    const room = roomThere(signIns, "max", NOW);
    expect(room?.account.id).toBe("pro");
    expect(room?.across).toBe(false);
  });

  it("offers the other side's account, saying it is across, when only it has room", () => {
    const signIns = there([spent, claude("seat", { planSide: "work" })], { max: 0, seat: 95 });
    const room = roomThere(signIns, "max", NOW);
    expect(room?.account.id).toBe("seat");
    expect(room?.across).toBe(true);
  });

  it("offers nothing when no other account there serves with allowance left", () => {
    const signIns = there(
      [spent, claude("pro", { planSide: "personal" }), claude("off", { enabled: false })],
      { max: 0, pro: 0, off: 90 },
    );
    expect(roomThere(signIns, "max", NOW)).toBeUndefined();
  });
});
