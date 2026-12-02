import { describe, expect, it } from "vitest";
import { ClaudeAccountCards } from "./claudeAccountCards";

type Card = {
  id: string;
  title: string;
  body?: string;
  actions?: { id: string; effect?: unknown }[];
};

function world() {
  const state = {
    accounts: [
      { id: "acct_max", label: "alex@example.com", enabled: true },
      { id: "acct_seat", label: "alex@work.example", enabled: true },
    ],
    terminal: new Set<string>(),
    access: new Set<string>(),
    spent: new Set<string>(),
    waiting: new Map<string, string[]>(),
    apart: new Map<string, string[]>(),
    room: new Map<string, string>(),
    sides: { acct_max: "personal", acct_seat: "work" } as Record<string, "work" | "personal">,
    organizations: { acct_max: "Alex's Individual Org" } as Record<string, string>,
    up: new Map<string, Card>(),
    withdrawn: [] as string[],
  };
  const cards = new ClaudeAccountCards({
    accounts: () => state.accounts,
    organization: (id) => state.organizations[id],
    onTerminalLogin: (id) => state.terminal.has(id),
    onAccess: (id) => state.access.has(id),
    spent: (id) => state.spent.has(id),
    waitingOn: (id) => state.waiting.get(id) ?? [],
    waitingApart: (id) => state.apart.get(id) ?? [],
    roomElsewhere: (from) => {
      const to = state.room.get(from);
      return to ? { accountId: to, side: state.sides[to] } : undefined;
    },
    planSide: (id) => state.sides[id],
    cards: {
      raiseHostCard: (card) => {
        state.up.set(card.id, card as Card);
      },
      withdrawHostCard: (id) => {
        state.up.delete(id);
        state.withdrawn.push(id);
      },
    },
  });
  return { state, cards };
}

// The captain's claude-folder answer: an account connected before the update
// keeps the Terminal's login until one sign-in the app asks for on a card.
describe("the card asking an older Claude account to sign in once more", () => {
  it("asks once for an account still on the Terminal's login, and withdraws once it has its own folder", () => {
    const { state, cards } = world();
    state.terminal.add("acct_max");
    cards.sync();
    const card = state.up.get("card-claude-own-folder-acct_max");
    expect(card?.title).toBe("Sign in to alex@example.com once more");
    // The approved plan: it names the row's email and organization, so the
    // captain signs in as the same person.
    expect(card?.body).toContain("Sign in as alex@example.com in Alex&#39;s Individual Org");
    expect(card?.actions?.[0]?.effect).toEqual({
      kind: "host",
      op: "restore-account",
      arg: "acct_max",
    });
    // Put away by the captain, it is not raised again while nothing changed.
    state.up.clear();
    cards.sync();
    expect(state.up.size).toBe(0);
    state.terminal.delete("acct_max");
    cards.sync();
    expect(state.withdrawn).toContain("card-claude-own-folder-acct_max");
  });

  // The card is the only way to that sign-in, so a sign-in that leaves the
  // account on the Terminal's login must raise it again.
  it("asks again after a sign-in that left the account on the Terminal's login", () => {
    const { state, cards } = world();
    state.terminal.add("acct_max");
    cards.sync();
    // The card's click answers it; the sign-in it starts is refused.
    state.up.clear();
    cards.signInEnded("acct_max");
    expect(state.up.get("card-claude-own-folder-acct_max")?.title).toBe(
      "Sign in to alex@example.com once more",
    );
    // The next sign-in moves it: the card goes, and is not raised again.
    state.terminal.delete("acct_max");
    cards.signInEnded("acct_max");
    expect(state.up.has("card-claude-own-folder-acct_max")).toBe(false);
    expect(state.withdrawn).toContain("card-claude-own-folder-acct_max");
  });

  it("never asks an account that runs on access set up for Claude Code", () => {
    const { state, cards } = world();
    state.terminal.add("acct_max");
    state.access.add("acct_max");
    cards.sync();
    expect(state.up.size).toBe(0);
  });
});

// The captain's claude-midtask answer: work whose account ran out waits for
// the reset, and the app offers the move on a card.
describe("the card offering to move waiting Claude work", () => {
  it("offers the move to the account with room, naming the work, and goes when the account serves again", () => {
    const { state, cards } = world();
    state.accounts.push({ id: "acct_pro", label: "alex+pro@example.com", enabled: true });
    state.sides.acct_pro = "personal";
    state.spent.add("acct_max");
    state.waiting.set("acct_max", ["Fix the login timeout"]);
    state.room.set("acct_max", "acct_pro");
    cards.sync();
    const card = state.up.get("card-claude-switch-acct_max");
    expect(card?.title).toBe("Move waiting Claude work to alex+pro@example.com?");
    expect(card?.body).toContain("Fix the login timeout");
    expect(card?.body).not.toContain("different kind of plan");
    expect(card?.actions?.map((action) => action.id)).toEqual(["move", "keep-waiting"]);
    expect(card?.actions?.[0]?.effect).toEqual({
      kind: "host",
      op: "switch-claude-account",
      arg: "acct_max:acct_pro",
    });
    // Put away by the captain, it is not raised again while the work still waits.
    state.up.clear();
    cards.sync();
    expect(state.up.size).toBe(0);
    state.spent.delete("acct_max");
    cards.sync();
    expect(state.withdrawn).toContain("card-claude-switch-acct_max");
  });

  it("says so when the only room is on the other side, work or personal", () => {
    const { state, cards } = world();
    state.spent.add("acct_max");
    state.waiting.set("acct_max", ["Fix the login timeout"]);
    state.room.set("acct_max", "acct_seat");
    cards.sync();
    expect(state.up.get("card-claude-switch-acct_max")?.body).toContain(
      "is on a different kind of plan, work or personal",
    );
  });

  // The captain's keep-apart answer and review finding F4: work not yet
  // started whose project's side has no room waits, and the switch card
  // offers the other side's account for it, saying it crosses.
  it("offers work waiting to start on its project's spent side the other side's account, across", () => {
    const { state, cards } = world();
    state.apart.set("acct_max", ["Write the release notes"]);
    state.room.set("acct_max", "acct_seat");
    cards.sync();
    const card = state.up.get("card-claude-switch-acct_max");
    expect(card?.title).toBe("Move waiting Claude work to alex@work.example?");
    expect(card?.body).toContain("Write the release notes");
    expect(card?.body).toContain("has not started yet");
    expect(card?.body).toContain("Each task starts there.");
    expect(card?.body).not.toContain("Each conversation carries on there.");
    expect(card?.body).toContain("is on a different kind of plan, work or personal");
    expect(card?.actions?.[0]?.effect).toEqual({
      kind: "host",
      op: "switch-claude-account",
      arg: "acct_max:acct_seat",
    });
    state.apart.clear();
    cards.sync();
    expect(state.withdrawn).toContain("card-claude-switch-acct_max");
  });

  it("offers nothing while no other account has room, or nothing waits", () => {
    const { state, cards } = world();
    state.spent.add("acct_max");
    state.waiting.set("acct_max", ["Fix the login timeout"]);
    cards.sync();
    expect(state.up.size).toBe(0);
    state.waiting.clear();
    state.room.set("acct_max", "acct_seat");
    cards.sync();
    expect(state.up.size).toBe(0);
  });
});
