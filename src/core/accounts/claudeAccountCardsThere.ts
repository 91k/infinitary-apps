import { standingCutOff } from "@shared/accounts";
import * as m from "@shared/i18n/messages.generated";
import { CLAUDE_PROVIDER_ID } from "@shared/providers";
import { type DeviceSignIns, signInPlace, wordedPlace } from "@shared/signIns";
import {
  claudeOwnFolderCard,
  claudeOwnFolderCardId,
  claudeSwitchCard,
  claudeSwitchCardId,
} from "../orchestrator/hostCards";
import { accountKey } from "../placed/placedAccounts";
import { roomThere } from "../routing/computerPool";
import type { ClaudeAccountCardsOptions } from "./claudeAccountCards";

/**
 * The same two cards about Claude accounts for each computer that runs
 * work, read from what it last said of its own sign-ins (docs/claude-client.md,
 * "On a computer that runs work"), each card naming the account by its key
 * there (`accountKey`) and saying where it is:
 *
 * - A Claude account there still on that computer's Terminal login
 *   (`claudeLogin` `terminal`) is asked once for the one sign-in, from a
 *   pasted code, that moves it into a folder of its own there.
 * - Started work there waiting on a spent Claude account there is offered,
 *   once, a move to another account of that computer's own with allowance,
 *   one on the same plan side first; only the click moves it, and never to
 *   this Mac or another computer.
 *
 * A card goes when its condition ends, the account leaves that computer's
 * list, or the computer leaves the home. A computer that has said nothing of
 * its sign-ins yet keeps what it had.
 */
export type ClaudeAccountCardsThereOptions = {
  computers: () => readonly Pick<
    DeviceSignIns,
    "deviceId" | "name" | "user" | "onThisMac" | "signIns"
  >[];
  /** The titles of started tasks on that computer still bound to its account there. */
  waitingOn: (deviceId: string, accountId: string) => string[];
  cards: ClaudeAccountCardsOptions["cards"];
  now: () => number;
};

export class ClaudeAccountCardsThere {
  /** Keys (`accountKey`) of the accounts asked to move into a folder of their own. */
  private readonly askedToMove = new Set<string>();
  /** Keys of the spent accounts whose waiting work was offered a move. */
  private readonly offered = new Set<string>();

  constructor(private readonly options: ClaudeAccountCardsThereOptions) {}

  sync(): void {
    const now = this.options.now();
    const listed = new Set<string>();
    const silent = new Set<string>();
    for (const device of this.options.computers()) {
      const signIns = device.signIns;
      if (!signIns) {
        silent.add(device.deviceId);
        continue;
      }
      const where = wordedPlace(signInPlace(device)).where;
      for (const account of signIns.accounts) {
        if (account.providerId !== CLAUDE_PROVIDER_ID) continue;
        const key = accountKey(device.deviceId, account.id);
        listed.add(key);
        const legacy =
          account.enabled && account.claudeLogin === "terminal" && account.access === undefined;
        if (legacy && !this.askedToMove.has(key)) {
          this.askedToMove.add(key);
          this.options.cards.raiseHostCard(
            claudeOwnFolderCard({ accountId: key, label: account.label, where }),
          );
        } else if (!legacy && this.askedToMove.delete(key)) {
          this.options.cards.withdrawHostCard(
            claudeOwnFolderCardId(key),
            m.cardClaudeOwnFolderMoved(),
          );
        }
        const spent = account.enabled && standingCutOff(account, now)?.class === "no_headroom";
        const waiting = spent ? this.options.waitingOn(device.deviceId, account.id) : [];
        if (waiting.length === 0) {
          if (this.offered.delete(key))
            this.options.cards.withdrawHostCard(
              claudeSwitchCardId(key),
              m.cardClaudeSwitchNothingWaits(),
            );
          continue;
        }
        if (this.offered.has(key)) continue;
        const room = roomThere(signIns, account.id, now);
        if (!room) continue;
        this.offered.add(key);
        this.options.cards.raiseHostCard(
          claudeSwitchCard({
            from: { id: key, label: account.label },
            to: { id: accountKey(device.deviceId, room.account.id), label: room.account.label },
            tasks: waiting,
            across: room.across,
            where,
          }),
        );
      }
    }
    // An account a computer no longer lists, or a computer the home let go,
    // takes its cards with it.
    const gone = (key: string) =>
      !listed.has(key) && !silent.has(key.slice(key.lastIndexOf("@") + 1));
    for (const key of [...this.askedToMove].filter(gone)) {
      this.askedToMove.delete(key);
      this.options.cards.withdrawHostCard(claudeOwnFolderCardId(key), m.cardClaudeAccountRemoved());
    }
    for (const key of [...this.offered].filter(gone)) {
      this.offered.delete(key);
      this.options.cards.withdrawHostCard(claudeSwitchCardId(key), m.cardClaudeAccountRemoved());
    }
  }
}
