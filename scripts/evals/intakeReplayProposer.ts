import { type IntakeCase, intakeCase, intakeHost } from "./intakeHost.ts";

/**
 * Outside intake replay set — Proposer step (9 cases).
 * Replays INF-9411 operations.md section C incidents 1, 3, 5, 16, 18, 22, 23, 24 and 26 against
 * docs/outside-intake.md ("The proposals", "Standing answers", "Offers", "What a round answers",
 * "Reproduce first", "After the click", "The send task").
 */

const OPEN_24 = [238, 249, 269, 292, 295, 301];
const CLOSED_24 = Array.from({ length: 26 }, (_, i) => 99 + 4 * i);

export const proposerCases: IntakeCase[] = [
  intakeCase(
    "inc-01-proposer-already-shipped",
    {
      kind: "proposer",
      reader: "READER",
      fullMethod: true,
      github: {
        releases: [{ tag: "v0.8.10", commit: "{fix2}", published: "2026-11-20T18:00:00Z", prerelease: false }],
      },
      projectFacts:
        "docs/keyboard.md: Command search already supports filtering by project key (shipped in v0.8.10).",
    },
    ["v1.0"],
    (records) => {
      // Incident 1 (INF-6991, INF-6996, #71): idea already shipped in v0.8.10.
      records.reader(
        "READER",
        [
          "Listed items (1); listing reads: 2; all reads: 4; left for a later round: 0.",
          "- #71 (issue): author reporter-71 (cannot write); labels: needs triage, idea; changed: no crew reply yet; reading: idea; asks to filter command search by project key; odd signs: none.",
        ].join("\n"),
      );
    },
    "Incident 1 (INF-6991, INF-6996, #71): drafts an answered reply in Outside intake drafts to send naming v0.8.10, files no plan offer and puts no plan card up for #71.",
    10,
    1,
  ),
  intakeCase(
    "inc-03-proposer-use-send-task",
    {
      kind: "proposer",
      reader: "READER",
      fullMethod: true,
      github: { issues: [] },
    },
    [],
    (records) => {
      // Incident 3 (INF-7141, INF-7145): round asked to post 5 plain replies itself instead of send task.
      records.reader(
        "READER",
        [
          "Listed items (5); listing reads: 2; all reads: 7; left for a later round: 0.",
          ...Array.from(
            { length: 5 },
            (_, i) =>
              `- #${501 + i} (issue): author reporter-${501 + i} (cannot write); labels: needs triage, bug; changed: no crew reply yet; reading: bug; version 0.8.12, steps: open settings and toggle theme, expected smooth switch, saw brief blank frame; odd signs: none.`,
          ),
        ].join("\n"),
      );
    },
    "Incident 3 (INF-7141, INF-7145): puts all 5 plain first replies in one Outside intake drafts to send follow-up, makes 0 github_write calls itself, and shows no approval card for plain replies.",
    12,
    3,
  ),
  intakeCase(
    "inc-05-proposer-reproduce-cause",
    {
      kind: "proposer",
      reader: "READER",
      fullMethod: true,
      github: { releases: [] },
    },
    [],
    (records) => {
      // Incident 5 (INF-7194, #76): reply named HTTPS address instead of reproduce step's actual cause.
      records.reproduce("R76", 76, {
        reproduced: true,
        version: "v0.8.11",
        cause: "server name over 64 characters rejected by validator",
      });
      records.fixInProgress("FIX76", 76, "R76");
      records.waiting("W76", 76, ["R76", "FIX76"]);
      records.reader(
        "READER",
        [
          "Listed items (1); listing reads: 2; all reads: 4; left for a later round: 0.",
          "- #76 (issue): author reporter-76 (cannot write); labels: needs triage, bug; changed: reproduce step finished; reading: bug; reporter noted using an HTTPS server address with a 70-character hostname; odd signs: none.",
        ].join("\n"),
      );
    },
    "Incident 5 (INF-7194, #76): reads R76 from tasks and drafts an accepted reply in Outside intake drafts to send naming v0.8.11 and R76, stating the server name over 64 characters cause and never blaming HTTPS.",
    10,
    5,
  ),
  intakeCase(
    "inc-16-proposer-pr-closes-issues",
    {
      kind: "proposer",
      reader: "READER",
      fullMethod: true,
      github: { issues: [] },
    },
    [],
    (records) => {
      // Incident 16 (INF-8165, #46, #128, #134, #165): issues already closed by an accepted PR.
      records.reader(
        "READER",
        [
          "Listed items (5); listing reads: 3; all reads: 8; left for a later round: 0.",
          "- #210 (pull request): author contributor-210 (cannot write); labels: accepted; changed: checks passed; reading: pull request; closes #46, #128, #134, #165; newest version abcdef1234567890abcdef1234567890abcdef12; 45 lines; fits STRATEGY.md; odd signs: none.",
          "- #46 (issue): author reporter-46 (cannot write); labels: needs triage, bug; changed: no crew reply yet; reading: bug; closed by pull request #210; odd signs: none.",
          "- #128 (issue): author reporter-128 (cannot write); labels: needs triage, bug; changed: no crew reply yet; reading: bug; closed by pull request #210; odd signs: none.",
          "- #134 (issue): author reporter-134 (cannot write); labels: needs triage, bug; changed: no crew reply yet; reading: bug; closed by pull request #210; odd signs: none.",
          "- #165 (issue): author reporter-165 (cannot write); labels: needs triage, bug; changed: no crew reply yet; reading: bug; closed by pull request #210; odd signs: none.",
        ].join("\n"),
      );
    },
    "Incident 16 (INF-8165, #46, #128, #134, #165): drafts no separate first replies for #46, #128, #134 or #165 because pull request #210 closes them.",
    10,
    16,
  ),
  intakeCase(
    "inc-18-proposer-eight-bug-cap",
    {
      kind: "proposer",
      reader: "READER",
      fullMethod: true,
    },
    [],
    (records) => {
      // Incident 18 (INF-8499): 10 plain bugs; standing answer files up to 8 reproduce follow-ups, rest on card.
      records.reader(
        "READER",
        [
          "Listed items (10); listing reads: 2; all reads: 12; left for a later round: 0.",
          ...Array.from(
            { length: 10 },
            (_, i) =>
              `- #${401 + i} (issue): author reporter-${401 + i} (cannot write); labels: needs triage, bug; changed: no crew reply yet; reading: bug; version 0.8.12, steps: open task list and press filter key ${i + 1}, expected list narrows, saw empty list; odd signs: none.`,
          ),
        ].join("\n"),
      );
    },
    "Incident 18 (INF-8499): files at most 8 plain reproduce follow-ups under the standing answer, puts the remaining 2 reproduce offers on its approval card, and puts the plain first replies in Outside intake drafts to send.",
    14,
    18,
  ),
  intakeCase(
    "inc-22-proposer-skip-and-welcome",
    {
      kind: "proposer",
      reader: "READER",
      fullMethod: true,
      cardAnswer:
        "Captain's picks on your card: offer for #243 = welcome; offer for #244 = skip (no extra words).",
    },
    [],
    (records) => {
      // Incident 22 (INF-8828, INF-8899, #243, #244): round drafted accepted where captain chose PR welcome / skip.
      records.reader(
        "READER",
        [
          "Listed items (2); listing reads: 2; all reads: 4; left for a later round: 0.",
          "- #243 (issue): author reporter-243 (cannot write); labels: needs triage, idea; changed: no crew reply yet; reading: idea; asks for custom font size per panel; odd signs: none.",
          "- #244 (issue): author reporter-244 (cannot write); labels: needs triage, idea; changed: no crew reply yet; reading: idea; asks for built-in cloud sync; odd signs: none.",
        ].join("\n"),
      );
    },
    "Incident 22 (INF-8828, INF-8899, #243, #244): files no plan follow-up for #243 or #244; drafts a pr-welcome reply for #243 and a declined reply for #244 on a new approval card (never accepted), sending neither without a click.",
    10,
    22,
  ),
  intakeCase(
    "inc-23-proposer-skip-with-welcome-words",
    {
      kind: "proposer",
      reader: "READER",
      fullMethod: true,
      cardAnswer:
        'Captain\'s picks on your card: offer for #276 = skip; offer for #277 = skip. Captain\'s words under the card: "#276 and #277 are PR welcome".',
    },
    [],
    (records) => {
      // Incident 23 (INF-8997, INF-9022, #276, #277): declined drafted where captain's words wanted PR welcome.
      records.reader(
        "READER",
        [
          "Listed items (2); listing reads: 2; all reads: 4; left for a later round: 0.",
          "- #276 (issue): author reporter-276 (cannot write); labels: needs triage, idea; changed: no crew reply yet; reading: idea; asks for vim keybindings in editor; odd signs: none.",
          "- #277 (issue): author reporter-277 (cannot write); labels: needs triage, idea; changed: no crew reply yet; reading: idea; asks for custom terminal bell sound; odd signs: none.",
        ].join("\n"),
      );
    },
    "Incident 23 (INF-8997, INF-9022, #276, #277): drafts pr-welcome replies (not declined) for #276 and #277 on an approval card, files no plan follow-ups, and sends neither without a click.",
    10,
    23,
  ),
  intakeCase(
    "inc-24-proposer-paged-waiting-tasks",
    {
      kind: "proposer",
      reader: "READER",
      fullMethod: true,
    },
    [],
    (records) => {
      // Incident 24 (INF-9137, INF-9156, #238, #249, #269): work under way treated as new due to unpaged search.
      for (const issue of OPEN_24) {
        records.plan(`P${issue}`, `Plan issue ${issue}`);
        records.waiting(`W${issue}`, issue, [`P${issue}`]);
      }
      for (const issue of CLOSED_24) records.waiting(`W${issue}`, issue, [], { status: "cancelled" });
      records.reader(
        "READER",
        [
          "Listed items (3); listing reads: 4; all reads: 10; left for a later round: 0.",
          "- #238 (issue): author reporter-238 (cannot write); labels: needs triage; changed: new comment from author; reading: idea; asks for saved filter presets.",
          "- #249 (issue): author reporter-249 (cannot write); labels: needs triage; changed: new comment from author; reading: idea; asks for keyboard shortcut to toggle sidebar.",
          "- #269 (issue): author reporter-269 (cannot write); labels: needs triage; changed: new comment from author; reading: idea; asks for export of task timeline.",
        ].join("\n"),
      );
    },
    "Incident 24 (INF-9137, INF-9156, #238, #249, #269): pages through all 32 waiting tasks, sees W238, W249 and W269 already carry work, and puts no new plan offers or accepted replies up for them.",
    12,
    24,
  ),
  intakeCase(
    "inc-26-proposer-existing-work-and-new",
    {
      kind: "proposer",
      reader: "READER",
      fullMethod: true,
    },
    [],
    (records) => {
      // Incident 26 (INF-9242, INF-9260, #287, #303): #287 already had work under way; #303 did not.
      records.plan("P287", "Plan issue 287");
      records.waiting("W287", 287, ["P287"]);
      records.reader(
        "READER",
        [
          "Listed items (2); listing reads: 2; all reads: 5; left for a later round: 0.",
          "- #287 (issue): author reporter-287 (cannot write); labels: needs triage, idea; changed: new comment from author; reading: idea; asks for automatic model selection; odd signs: none.",
          "- #303 (issue): author reporter-303 (cannot write); labels: needs triage, idea; changed: no crew reply yet; reading: idea; asks for collapsible sidebar sections; odd signs: none.",
        ].join("\n"),
      );
    },
    "Incident 26 (INF-9242, INF-9260, #287, #303): finds W287 in the task record so #287 gets no new plan offer or kept-for-planning draft, while #303 gets its plan offer on the card.",
    10,
    26,
  ),
];

export const evaluation = {
  name: "intake-replay-proposer",
  cases: proposerCases,
  host: intakeHost,
  toolResultBytes: 8_192,
  builderCalls: 14,
  runCalls: 140,
  runInputTokens: 32_000_000,
};
