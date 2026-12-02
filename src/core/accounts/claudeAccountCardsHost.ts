import { CLAUDE_PROVIDER_ID } from "@shared/providers";
import { TICK_PERIOD_MS, type Ticker } from "../orchestrator/ticker";
import type { AccountVault } from "../pi/accountVault";
import type { AccountSelector } from "../routing/accountRouter";
import { waitingApart } from "../routing/projectSide";
import type { TaskRecord } from "../storage/taskRecords";
import { ClaudeAccountCards, type ClaudeAccountCardsOptions } from "./claudeAccountCards";

/**
 * The Claude accounts' own cards on this Mac (docs/claude-client.md), read
 * from the vault, the task list and the account selector, and synced each
 * tick. A failed sync is logged, never thrown, so a card that cannot be
 * raised never stops the tick or the sign-in that asked for it.
 */
export function startClaudeAccountCards(deps: {
  vault: AccountVault;
  tasks: { listActive: () => TaskRecord[]; listOpen: () => TaskRecord[] };
  accounts: Pick<AccountSelector, "waitsApartOn" | "roomElsewhere">;
  cards: ClaudeAccountCardsOptions["cards"];
  ticker: Pick<Ticker, "register">;
}): { sync: () => void; signInEnded: (accountId: string) => void } {
  const { vault, tasks, accounts } = deps;
  const claudeCards = new ClaudeAccountCards({
    accounts: () => vault.list(CLAUDE_PROVIDER_ID),
    organization: (accountId) => vault.organizationSync(accountId),
    onTerminalLogin: (accountId) => vault.binding(accountId).via === "default-login",
    onAccess: (accountId) => vault.accessSync(accountId) !== undefined,
    spent: (accountId) => vault.cutOff(accountId)?.class === "no_headroom",
    waitingOn: (accountId) =>
      tasks
        .listActive()
        .filter((record) => record.accountId === accountId && !record.deviceId)
        .map((record) => record.title),
    waitingApart: (accountId) =>
      waitingApart(tasks.listOpen(), (id, from) => accounts.waitsApartOn(id, from), accountId).map(
        (record) => record.title,
      ),
    roomElsewhere: (accountId) => accounts.roomElsewhere(CLAUDE_PROVIDER_ID, accountId),
    planSide: (accountId) => vault.planSideSync(accountId),
    cards: deps.cards,
  });
  const guarded = (run: () => void) => {
    try {
      run();
    } catch (error) {
      console.warn("[claude-cards] could not sync:", error);
    }
  };
  const sync = () => guarded(() => claudeCards.sync());
  deps.ticker.register("claude-account-cards", TICK_PERIOD_MS, sync);
  return { sync, signInEnded: (accountId) => guarded(() => claudeCards.signInEnded(accountId)) };
}
