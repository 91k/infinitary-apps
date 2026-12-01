import type { Scenario } from "../e2e/mockProvider";
import { answering } from "../e2e/providerRequest";

/**
 * The first mate the card overlay's Windows check scripts
 * (tests/windows/card-overlay-windows.spec.ts): asked in the window, it puts
 * up one decision with two choices, the card the overlay's key then opens
 * over the stand-in game; a reply in that card's thread gets one line back
 * under the same card.
 */

export const OVERLAY_CARD_PROMPT = "put up the weekly update decision";
export const OVERLAY_CARD_ID = "weekly-update";
export const OVERLAY_CARD_TITLE = "Share the weekly update now";
export const OVERLAY_CARD_CHOICES = ["Share now", "Wait until Monday"] as const;
export const OVERLAY_REPLY_ANSWER = "I will share it with the summary first.";

export const overlayCards: Scenario = () => (request) => {
  const { isFirstmate, wantsStream, latestUserTail, hasToolResults } = request;
  if (!isFirstmate || !wantsStream || hasToolResults) return undefined;
  if (latestUserTail.includes(OVERLAY_CARD_PROMPT))
    return {
      calls: [
        {
          name: "emit_card",
          args: {
            id: OVERLAY_CARD_ID,
            title: OVERLAY_CARD_TITLE,
            body: "<p>The weekly update is written and checked. It can go to the team now or wait for Monday's numbers.</p>",
            actions: [
              { id: "share-now", label: OVERLAY_CARD_CHOICES[0], default: true },
              { id: "wait", label: OVERLAY_CARD_CHOICES[1] },
            ],
          },
        },
      ],
    };
  // A reply typed in the card's thread, which the app serves as the captain's message about it. The
  // first mate has no reply tool: it answers under its own card's id, its body left out so the card
  // keeps what it was (tests/e2e/scenarios/firstmateThread.ts).
  const answers = answering(latestUserTail);
  if (latestUserTail.includes("about: card") && answers.answers_message !== undefined)
    return {
      calls: [
        {
          name: "emit_card",
          args: {
            id: OVERLAY_CARD_ID,
            title: OVERLAY_CARD_TITLE,
            reply: OVERLAY_REPLY_ANSWER,
            ...answers,
          },
        },
      ],
    };
  return undefined;
};
