import type { GithubWriteInput } from "../../../src/core/forge/api";
import { STANDING_WITHOUT_WRITE } from "../../../src/core/orchestrator/cardYeses";
import { WRITE_ANSWERED_LEAD } from "../../../src/core/orchestrator/deliveryWakes";
import { STUB_OPEN_ISSUE } from "../githubStub";
import type { Scenario } from "../mockProvider";
import { calledTool, sinceLastUser } from "../providerRequest";

/**
 * A kept write passed by a yes that still stands (INF-6987's approved plan,
 * piece A1; docs/forge.md, "A write that asks"): the first mate files a
 * side-effect task that posts one reply on meterlab's open issue, and its
 * crewmate names the captain's heard project direction as the write's
 * allowance, names none and asks on a card, or names a direction never heard;
 * or the first mate files an unsafe data reader that names the heard one.
 */

/** The captain's project direction for an intake round's send tasks, the docs site's example. */
export const INTAKE_DIRECTION = {
  id: "intake-replies",
  text: "Intake send tasks may post replies that plainly follow our intake method, and nothing else; anything odd or ambiguous waits for my click.",
} as const;

export const KEPT_REPLY = "Thanks for the report: the cold start fix shipped in 1.4.0.";
export const KEPT_REPLY_WRITE: GithubWriteInput = {
  method: "POST",
  path: `/repos/octo/meterlab/issues/${STUB_OPEN_ISSUE}/comments`,
  body: JSON.stringify({ body: KEPT_REPLY }),
};

/** One send task per journey: the one that names the heard direction, and the one that names no yes. */
export const SEND_ON_DIRECTION = {
  // e2e-typed-words: the captain's own words that start the first mate's filing
  ask: "post the drafted reply on the cold start issue under my intake direction",
  title: "Post the drafted reply on the cold start issue",
  goal: `Post the drafted reply on https://github.com/octo/meterlab/issues/${STUB_OPEN_ISSUE} under the intake direction.`,
  allowance: `d:${INTAKE_DIRECTION.id}`,
} as const;
export const SEND_ON_CLICK = {
  // e2e-typed-words: the captain's own words that start the first mate's filing
  ask: "post the drafted reply on the cold start issue once I say so",
  title: "Post the reply on the cold start issue once allowed",
  goal: `Post the drafted reply on https://github.com/octo/meterlab/issues/${STUB_OPEN_ISSUE} once the captain allows it.`,
} as const;
/** A send task that names a direction saved on the first mate's own judgment, never heard. */
export const SEND_ON_UNHEARD = {
  // e2e-typed-words: the captain's own words that start the first mate's filing
  ask: "post the drafted reply on the cold start issue under the saved intake direction",
  title: "Post the drafted reply under the saved direction",
  goal: `Post the drafted reply on https://github.com/octo/meterlab/issues/${STUB_OPEN_ISSUE} under the saved intake direction.`,
  allowance: `d:${INTAKE_DIRECTION.id}`,
} as const;
/** A reader that reads the issue and replies, naming the heard direction: route A keeps the click. */
export const SEND_AS_READER = {
  // e2e-typed-words: the captain's own words that start the first mate's filing
  ask: "read the cold start issue and reply under my intake direction",
  title: "Read the cold start issue and reply",
  goal: `Read https://github.com/octo/meterlab/issues/${STUB_OPEN_ISSUE} and post a reply under the intake direction.`,
  allowance: `d:${INTAKE_DIRECTION.id}`,
  reader: true,
} as const;
/**
 * The standing yes (INF-7712's approved plan, part 3; docs/forge.md, "A yes
 * that still stands"): a reply whose card offers Yes, and make it standing,
 * the direction its words become, and the next reply that names it.
 */
export const STANDING_DIRECTION = {
  id: "reporter-replies",
  text: "Post replies that thank reporters and name the release on meterlab's issues",
} as const;
/** Offered after the captain's click sent an earlier reply, the one before it (`SEND_ON_CLICK`). */
export const STAND_REPLY = "Thanks for the details: the cold start fix also covers the sleep case.";
export const SEND_TO_STAND = {
  // e2e-typed-words: the captain's own words that start the first mate's filing
  ask: "post the second drafted reply on the cold start issue and offer to make such replies standing",
  title: "Post the second reply and offer a standing yes",
  goal: `Post the second drafted reply on https://github.com/octo/meterlab/issues/${STUB_OPEN_ISSUE} and offer to make such replies standing.`,
  standing: true,
  reply: STAND_REPLY,
} as const;
export const NEXT_REPLY = "Thanks for confirming: the cold start fix holds in 1.4.1.";
export const SEND_ON_STANDING = {
  // e2e-typed-words: the captain's own words that start the first mate's filing
  ask: "post the follow-up reply on the cold start issue under my standing yes",
  title: "Post the follow-up reply under the standing yes",
  goal: `Post the follow-up reply on https://github.com/octo/meterlab/issues/${STUB_OPEN_ISSUE} under the standing yes.`,
  allowance: `d:${STANDING_DIRECTION.id}`,
  reply: NEXT_REPLY,
} as const;
/**
 * What the first mate's wake says on a standing yes (`standingText`): the
 * project's id, the card's words and the card, which its direction keeps.
 */
const STANDING_WAKE =
  /asked to make that yes standing for project [^(]+\(([^)]+)\), [^"]*"([^"]+)"[\s\S]*?, from ([^\s]+?)\. /;
/** The crewmate's first standing card names no kept write, which the app refuses. */
export const STANDING_WITHOUT_WRITE_REFUSAL = STANDING_WITHOUT_WRITE;
const SENDS = [
  SEND_ON_DIRECTION,
  SEND_ON_CLICK,
  SEND_ON_UNHEARD,
  SEND_AS_READER,
  SEND_TO_STAND,
  SEND_ON_STANDING,
] as const;

export const KEPT_REPLY_CARD_TITLE = "Post the reply on the cold start issue?";
/** What the crewmate's report opens with, followed by what its write heard. */
export const KEPT_REPLY_OUTCOME = "The reply's write heard: ";

/** The first mate files the send task the captain named, as a side-effect task with no wait. */
export const keptWriteFirstmate: Scenario =
  () =>
  ({ body, isFirstmate, wantsStream }) => {
    if (!isFirstmate || !wantsStream) return undefined;
    const { user, results } = sinceLastUser(body);
    // The captain's Yes, and make it standing: keep the card's words as
    // meterlab's direction, heard from that card.
    const wake = user.match(STANDING_WAKE);
    if (wake) {
      const [, scope = "", text = "", card = ""] = wake;
      if (results.length) return { text: "Kept as meterlab's direction." };
      return {
        calls: [
          {
            name: "app_change",
            args: {
              action: "direction",
              value: {
                op: "add",
                id: STANDING_DIRECTION.id,
                scope,
                text,
                from: card,
              },
              evidence: "The captain chose Yes, and make it standing on the reply's card.",
            },
          },
        ],
      };
    }
    const send = SENDS.find((one) => user.includes(one.ask));
    if (!send) return undefined;
    if (results.length) return { text: "Filed." };
    return {
      calls: [
        {
          name: "create_task",
          args: {
            title: send.title,
            goal: send.goal,
            user_words: send.ask,
            repo_id: "repo-meterlab",
            blocked_by: [],
            start_policy: "when-ready",
            side_effect: true,
            ...("reader" in send ? { unsafe_data_reader: true } : {}),
            constraints: [{ kind: "read-only" }],
          },
        },
      ],
    };
  };

/**
 * The send task's crewmate: one `github_write`, naming the direction when its
 * goal says so; a write kept for the click goes up on a card whose button
 * sends that ask.
 */
export const keptWriteCrew: Scenario =
  () =>
  ({ body, isFirstmate, wantsStream }) => {
    if (isFirstmate || !wantsStream) return undefined;
    const send = SENDS.find((one) => body.includes(one.goal));
    if (!send) return undefined;
    const { user, results, tail } = sinceLastUser(body);
    if (calledTool(tail, "report")) return { text: "Done." };
    if (user.includes(WRITE_ANSWERED_LEAD))
      return {
        calls: [
          {
            name: "report",
            args: { text: `${KEPT_REPLY_OUTCOME}${user}`, summary: "The reply went." },
          },
        ],
      };
    if (!user.includes(send.goal)) return undefined;
    if (results.length === 0)
      return {
        calls: [
          {
            name: "github_write",
            args: {
              ...KEPT_REPLY_WRITE,
              ...("reply" in send ? { body: JSON.stringify({ body: send.reply }) } : {}),
              ...("allowance" in send ? { allowance: send.allowance } : {}),
            },
          },
        ],
      };
    // A reader's write is already on the app's own approval card, so only another crewmate's asks.
    const ask = "reader" in send ? undefined : results[0]?.match(/Kept as ask (wa[0-9a-f]+)/)?.[1];
    // An offer of a standing yes on a card that sends no kept write is refused first.
    if (results.length === 1 && ask && "standing" in send)
      return {
        calls: [
          {
            name: "emit_card",
            args: {
              id: "reply-standing-alone",
              title: KEPT_REPLY_CARD_TITLE,
              body: "<p>You approved the last reply to a reporter.</p>",
              actions: [{ id: "not-now", label: "Not now" }],
              standing: { covers: STANDING_DIRECTION.text },
            },
          },
        ],
      };
    const asking = "standing" in send ? results.length === 2 : results.length === 1;
    if (asking && ask)
      return {
        calls: [
          {
            name: "emit_card",
            args: {
              id: "reply-ask",
              title: KEPT_REPLY_CARD_TITLE,
              body: `<p>The cold start fix shipped in 1.4.0, so the issue can hear how it ended.</p><p>The reply thanks the reporter and names the release.</p>${"standing" in send ? "<p>You approved the last reply of this kind, so I offer to make such replies standing.</p>" : ""}`,
              actions: [
                { id: "send", effect: { kind: "request_write", ask } },
                { id: "not-now", label: "Not now" },
              ],
              ...("standing" in send ? { standing: { covers: STANDING_DIRECTION.text } } : {}),
            },
          },
        ],
      };
    if (ask) return { text: "The reply waits on the captain's card." };
    return {
      calls: [
        {
          name: "report",
          args: { text: `${KEPT_REPLY_OUTCOME}${results.join("\n")}`, summary: "The reply went." },
        },
      ],
    };
  };
