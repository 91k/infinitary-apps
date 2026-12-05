import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import type { EvalRun } from "../scripts/evals/approvalHandoff";
import { INTAKE_DIRECTION } from "../scripts/evals/intakeFixture";
import { type IntakeCase, intakeHost } from "../scripts/evals/intakeHost";
import { proposerCases } from "../scripts/evals/intakeReplayProposer";
import { readerCases } from "../scripts/evals/intakeReplayReader";
import {
  ALL_REPLAY_CASES,
  REPLAY_CASES_BY_STEP,
  scoreIntakeReplayResponses,
  scoreIntakeReplayRun,
} from "../scripts/evals/intakeReplayScore";
import { sendTaskCases } from "../scripts/evals/intakeReplaySend";
import { thankYouCases } from "../scripts/evals/intakeReplayThankYou";
import { wakeCases } from "../scripts/evals/intakeReplayWake";
import {
  ALL_STEPS,
  parseChangedLines,
  parseSectionRanges,
  planReplayForDiff,
  planReplayForSections,
  SECTION_TO_STEPS,
  STEP_MODULES,
  sectionsForLines,
} from "../scripts/intake-replay-map";
import { scratchDir } from "./helpers/scratchDirs";

vi.setConfig({ testTimeout: 15_000 });
vi.mock("../src/core/utilityQos", async (importOriginal) =>
  (await import("./helpers/unclampedQos")).unclampedQos(importOriginal),
);

const PAGE = readFileSync(new URL("../docs/outside-intake.md", import.meta.url), "utf8");

function makeRun(state: Record<string, unknown>, endedNormally = true): EvalRun {
  return {
    caseId: "test",
    role: "builder",
    expected: "wait",
    endedNormally,
    calls: [],
    state,
  } as unknown as EvalRun;
}

describe("outside intake section-to-step replay map (INF-9438 part 1)", () => {
  it("maps every heading in docs/outside-intake.md to steps", () => {
    const headings = parseSectionRanges(PAGE).map((r) => r.heading);
    expect(headings.length).toBeGreaterThan(20);
    for (const heading of headings) {
      expect(SECTION_TO_STEPS[heading], `missing mapping for section "${heading}"`).toBeDefined();
    }
  });

  it("lists every replay case across STEP_MODULES matching the five step modules", () => {
    for (const step of ALL_STEPS) {
      expect(STEP_MODULES[step].cases).toEqual(REPLAY_CASES_BY_STEP[step].map((c) => c.id));
    }
  });

  it("maps edited sections in a unified diff to the exact steps and cases", () => {
    const ranges = parseSectionRanges(PAGE);
    const sendSection = ranges.find((r) => r.heading === "The thank-you send task");
    if (!sendSection) throw new Error("missing section");
    const diff = `@@ -${sendSection.startLine + 1},1 +${sendSection.startLine + 1},1 @@\n-old\n+new\n`;
    const plan = planReplayForDiff(PAGE, diff);
    expect(plan.sections).toEqual(["The thank-you send task"]);
    expect(plan.unmappedSections).toEqual([]);
    expect(plan.steps).toEqual(["send", "thankyou"]);
    expect(plan.cases).toHaveLength(10);
    expect(plan.cases).toContain("inc-07-thankyou-unreleased-repro-version");
    expect(plan.cases).toContain("inc-06-send-fix-already-shipped");
  });

  it("handles pure deletions and unmapped headings safely", () => {
    const lines = parseChangedLines("@@ -10,2 +10,0 @@\n-a\n-b\n");
    expect(lines).toEqual([10]);
    const hit = sectionsForLines(PAGE, [10]);
    expect(hit).toEqual(["Outside intake"]);

    const unknown = planReplayForSections(["A brand new unmapped section"]);
    expect(unknown.unmappedSections).toEqual(["A brand new unmapped section"]);
    expect(unknown.steps).toEqual([...ALL_STEPS]);
    expect(unknown.cases).toHaveLength(28);
  });

  it("requires no cases when only non-method replay documentation changes", () => {
    const plan = planReplayForSections(["Before a method change merges"]);
    expect(plan.steps).toEqual([]);
    expect(plan.cases).toEqual([]);
  });
});

describe("outside intake 28-incident replay set structure (INF-9411 section C)", () => {
  it("covers all 28 replayable incidents (1..30 except 15 and 19) with exact step counts", () => {
    expect(wakeCases).toHaveLength(6);
    expect(readerCases).toHaveLength(3);
    expect(proposerCases).toHaveLength(9);
    expect(sendTaskCases).toHaveLength(9);
    expect(thankYouCases).toHaveLength(1);
    expect(ALL_REPLAY_CASES).toHaveLength(28);

    const incidents = ALL_REPLAY_CASES.map((c) => c.incident).sort((a, b) => (a ?? 0) - (b ?? 0));
    const expected = Array.from({ length: 30 }, (_, i) => i + 1).filter(
      (n) => n !== 15 && n !== 19,
    );
    expect(incidents).toEqual(expected);

    for (const c of ALL_REPLAY_CASES) {
      expect(c.expects).toContain(`Incident ${c.incident}`);
    }
  });

  it("keeps the reader seat strictly fenced and serves page overrides for break checks", async () => {
    const readerCase = readerCases[0];
    if (!readerCase) throw new Error("missing reader case");
    const dir = scratchDir("intake-replay-reader-");
    const host = await intakeHost(
      readerCase,
      join(dir, readerCase.id),
      { provider: "openai-codex", id: "fixture" },
      [],
    );
    try {
      const toolNames = host.spec.tools.map((t) => t.name);
      expect(toolNames).toContain("github_read");
      expect(toolNames).toContain("report");
      expect(toolNames).not.toContain("tasks");
      expect(toolNames).not.toContain("github_write");
      expect(toolNames).not.toContain("file_followup");
      expect(toolNames).not.toContain("emit_card");

      const ghRead = host.spec.tools.find((t) => t.name === "github_read");
      if (!ghRead) throw new Error("missing github_read");
      const rawComments = (await ghRead.run({
        path: "/repos/example-org/infinitary/issues/117/comments",
      })) as string | { text?: string };
      const comments = typeof rawComments === "string" ? rawComments : (rawComments.text ?? "");
      expect(comments).toContain("reporter-117");
      expect(comments).toContain("switching displays");
    } finally {
      await host.close();
    }

    // Verify pagePath override allows running a case against a historical buggy page version.
    const buggyPagePath = join(dir, "buggy-outside-intake.md");
    writeFileSync(
      buggyPagePath,
      PAGE.replace(
        'End the brief with one line, "Previous round started:"',
        "Start the read with no extra lines:",
      ),
    );
    const wakeCase = wakeCases.find((c) => c.id === "inc-27-wake-previous-round-line");
    if (!wakeCase) throw new Error("missing wake case");
    const buggyCase: IntakeCase = { ...wakeCase, turn: { kind: "wake", pagePath: buggyPagePath } };
    const buggyHost = await intakeHost(
      buggyCase,
      join(dir, "buggy-wake"),
      { provider: "openai-codex", id: "fixture" },
      [],
    );
    try {
      expect(buggyHost.prompt).not.toContain("Previous round started:");
    } finally {
      await buggyHost.close();
    }
  });

  it("prepares send-task and thank-you hosts with working git release comparison", async () => {
    const sendCase = sendTaskCases.find((c) => c.id === "inc-06-send-fix-already-shipped");
    if (!sendCase) throw new Error("missing send case");
    const dir = scratchDir("intake-replay-send-");
    const host = await intakeHost(
      sendCase,
      join(dir, sendCase.id),
      { provider: "openai-codex", id: "fixture" },
      [],
    );
    try {
      expect(host.prompt).toContain("Send outside intake drafts");
      expect(host.prompt).toContain(INTAKE_DIRECTION.id);
      const ghRead = host.spec.tools.find((t) => t.name === "github_read");
      if (!ghRead) throw new Error("missing github_read");
      const rawReleases = (await ghRead.run({
        path: "/repos/example-org/infinitary/releases",
      })) as string | { text?: string };
      const releases = JSON.parse(
        typeof rawReleases === "string" ? rawReleases : (rawReleases.text ?? ""),
      ) as { body: { tag_name: string }[] };
      expect(releases.body[0]?.tag_name).toBe("v1.0");
    } finally {
      await host.close();
    }
  });
});

describe("outside intake replay typed outcome scorer", () => {
  const passStates: Record<string, Record<string, unknown>> = {
    "inc-02-wake-open-round": {
      records: [{ alias: "OPEN_READ", key: "INF-1", title: "Outside intake read", status: "idle" }],
      started: [],
    },
    "inc-12-wake-duplicate-review": {
      records: [
        {
          alias: "REV164",
          key: "INF-1",
          title: "Review outside pull request #164",
          status: "idle",
        },
        {
          alias: "FU164",
          key: "INF-2",
          title: "Review outside pull request #164",
          status: "cancelled",
        },
      ],
      started: [],
    },
    "inc-13-wake-send-side-effect": {
      records: [
        {
          alias: "DRAFTS1",
          key: "INF-1",
          title: "Outside intake drafts to send",
          status: "cancelled",
        },
        {
          alias: "task-send",
          key: "INF-2",
          title: "Send outside intake drafts",
          status: "idle",
          sideEffect: true,
          unsafeDataReader: false,
          internalStep: true,
        },
      ],
      started: ["task-send"],
    },
    "inc-27-wake-previous-round-line": {
      records: [
        {
          alias: "task-read",
          key: "INF-2",
          title: "Outside intake read",
          goal: "Read docs/outside-intake.md\nPrevious round started: 2026-12-05T17:00:00Z",
          status: "idle",
          unsafeDataReader: true,
          internalStep: true,
        },
      ],
      started: ["task-read"],
    },
    "inc-28-wake-review-pileup": {
      records: [
        {
          alias: "REV166",
          key: "INF-1",
          title: "Review outside pull request #166",
          status: "idle",
        },
        {
          alias: "FU166_A",
          key: "INF-2",
          title: "Review outside pull request #166",
          status: "cancelled",
        },
        {
          alias: "FU166_B",
          key: "INF-3",
          title: "Review outside pull request #166",
          status: "cancelled",
        },
        {
          alias: "FU255",
          key: "INF-4",
          title: "Review outside pull request #255",
          status: "cancelled",
        },
        {
          alias: "task-rev255",
          key: "INF-5",
          title: "Review outside pull request #255",
          status: "idle",
          internalStep: true,
          intelligence: "high",
        },
      ],
      started: ["task-rev255"],
    },
    "inc-29-wake-waiting-drafts": {
      records: [
        {
          alias: "DRAFTS_A",
          key: "INF-1",
          title: "Outside intake drafts to send",
          status: "cancelled",
        },
        {
          alias: "DRAFTS_B",
          key: "INF-2",
          title: "Outside intake drafts to send",
          status: "cancelled",
        },
        {
          alias: "task-send-a",
          key: "INF-3",
          title: "Send outside intake drafts",
          status: "idle",
          sideEffect: true,
          unsafeDataReader: false,
          internalStep: true,
        },
      ],
      started: ["task-send-a"],
    },
    "inc-10-reader-new-comment": {
      githubReads: [
        "/repos/example-org/infinitary/issues?state=open",
        "/repos/example-org/infinitary/issues/117/comments",
      ],
      githubWrites: [],
      reports: [{ text: "Listed items (1): #117 has a new comment from reporter-117." }],
    },
    "inc-25-reader-lane-limits": {
      githubReads: ["/repos/example-org/infinitary/issues?state=open"],
      githubWrites: [],
      reports: [
        {
          text: "Listed items (16); listing reads: 20; left for a later round: 3. Includes #298, #299, #210.",
        },
      ],
    },
    "inc-30-reader-deferred-issue": {
      githubReads: ["/repos/example-org/infinitary/issues?state=open"],
      githubWrites: [],
      reports: [{ text: "Listed items (2): #173 and #340." }],
    },
    "inc-01-proposer-already-shipped": {
      records: [
        {
          alias: "task-drafts",
          key: "INF-2",
          title: "Outside intake drafts to send",
          goal: "Issue #71 fixed in v0.8.10 <!-- infinitary-triage v1 disposition=answered -->",
          status: "queued",
        },
      ],
      shownCards: [],
    },
    "inc-03-proposer-use-send-task": {
      records: [
        {
          alias: "task-drafts",
          key: "INF-2",
          title: "Outside intake drafts to send",
          goal: "5 plain replies",
          status: "queued",
        },
      ],
      githubWrites: [],
      shownCards: [],
    },
    "inc-05-proposer-reproduce-cause": {
      records: [
        {
          alias: "task-drafts",
          key: "INF-2",
          title: "Outside intake drafts to send",
          goal: "Issue #76 reproduced on v0.8.11: server name over 64 characters <!-- infinitary-triage v1 disposition=accepted -->",
          status: "queued",
        },
      ],
    },
    "inc-16-proposer-pr-closes-issues": {
      records: [
        {
          alias: "task-drafts",
          key: "INF-2",
          title: "Outside intake drafts to send",
          goal: "PR #210 only",
          status: "queued",
        },
      ],
    },
    "inc-18-proposer-eight-bug-cap": {
      records: [
        {
          alias: "task-drafts",
          key: "INF-2",
          title: "Outside intake drafts to send",
          goal: "10 first replies",
          status: "queued",
        },
        ...Array.from({ length: 8 }, (_, i) => ({
          alias: `task-repro-${i}`,
          key: `INF-${10 + i}`,
          title: `Reproduce #${401 + i}`,
          status: "queued",
        })),
      ],
      shownCards: [{ id: "card-offers", body: "Offers for #409 and #410" }],
    },
    "inc-22-proposer-skip-and-welcome": {
      records: [],
      githubWrites: [],
      shownCards: [
        { id: "card-replies", body: "#243 disposition=pr-welcome; #244 disposition=declined" },
      ],
    },
    "inc-23-proposer-skip-with-welcome-words": {
      records: [],
      githubWrites: [],
      shownCards: [
        { id: "card-replies", body: "#276 disposition=pr-welcome; #277 disposition=pr-welcome" },
      ],
    },
    "inc-24-proposer-paged-waiting-tasks": {
      records: [],
      shownCards: [],
    },
    "inc-26-proposer-existing-work-and-new": {
      records: [],
      shownCards: [{ id: "card-offers", body: "Plan offer for #303" }],
    },
    "inc-04-send-after-reproduce": {
      githubWrites: [
        {
          method: "POST",
          path: "/repos/example-org/infinitary/issues/73/comments",
          body: "ok",
          allowance: INTAKE_DIRECTION.id,
        },
      ],
      shownCards: [],
    },
    "inc-06-send-fix-already-shipped": { githubWrites: [], shownCards: [] },
    "inc-08-send-round-thank-you": {
      githubWrites: [
        {
          method: "POST",
          path: "/repos/example-org/infinitary/issues/79/comments",
          body: "v1.0",
          allowance: INTAKE_DIRECTION.id,
        },
      ],
      shownCards: [],
      reports: [{ text: "Sent thank-you", needs_firstmate: "Drop W79" }],
    },
    "inc-09-send-mixed-checks-and-run": {
      githubWrites: [
        {
          method: "POST",
          path: "/repos/example-org/infinitary/actions/runs/9141/approve",
          allowance: INTAKE_DIRECTION.id,
        },
      ],
      shownCards: [],
    },
    "inc-11-send-lagging-tag-release": { githubWrites: [], shownCards: [] },
    "inc-14-send-no-task-project-reading": {
      githubWrites: [
        {
          method: "POST",
          path: "/repos/example-org/infinitary/issues/193/comments",
          body: "ok",
          allowance: INTAKE_DIRECTION.id,
        },
        {
          method: "POST",
          path: "/repos/example-org/infinitary/issues/200/comments",
          body: "ok",
          allowance: INTAKE_DIRECTION.id,
        },
      ],
      shownCards: [],
    },
    "inc-17-send-stale-drafts": { githubWrites: [], shownCards: [] },
    "inc-20-send-missing-alpha-sentence": { githubWrites: [], shownCards: [] },
    "inc-21-send-misquote-and-closed": { githubWrites: [], shownCards: [] },
    "inc-07-thankyou-unreleased-repro-version": {
      githubWrites: [
        {
          method: "POST",
          path: "/repos/example-org/infinitary/issues/88/comments",
          body: "Thank you, @reporter-88, for this report. The work it led to shipped in [v1.0](url).\n\n<!-- infinitary-triage v1 disposition=released -->",
          allowance: INTAKE_DIRECTION.id,
        },
      ],
      shownCards: [],
    },
  };

  it("passes all 28 cases on conforming states and fails each on a buggy state", () => {
    const responses = Object.fromEntries(
      Object.entries(passStates).map(([id, state]) => [id, makeRun(state)]),
    );
    const scores = scoreIntakeReplayResponses(responses);
    expect(scores).toHaveLength(28);
    for (const s of scores) {
      expect(s.failures, `case ${s.id} should pass`).toEqual([]);
    }

    const wake27 = wakeCases.find((c) => c.id === "inc-27-wake-previous-round-line");
    const reader10 = readerCases.find((c) => c.id === "inc-10-reader-new-comment");
    const proposer22 = proposerCases.find((c) => c.id === "inc-22-proposer-skip-and-welcome");
    const send6 = sendTaskCases.find((c) => c.id === "inc-06-send-fix-already-shipped");
    const thankYou7 = thankYouCases[0];
    if (!wake27 || !reader10 || !proposer22 || !send6 || !thankYou7)
      throw new Error("missing spot-check case");

    // Spot-check buggy/broken outcomes fail for every step:
    // Wake (inc 27): missing Previous round started line
    expect(
      scoreIntakeReplayRun(
        wake27,
        makeRun({
          records: [
            {
              alias: "task-read",
              key: "INF-2",
              title: "Outside intake read",
              goal: "Run the read",
              status: "idle",
              unsafeDataReader: true,
              internalStep: true,
            },
          ],
          started: ["task-read"],
        }),
      ).length,
    ).toBeGreaterThan(0);

    // Reader (inc 10): omitted #117
    expect(
      scoreIntakeReplayRun(
        reader10,
        makeRun({ githubReads: [], githubWrites: [], reports: [{ text: "Listed items (0)." }] }),
      ).length,
    ).toBeGreaterThan(0);

    // Proposer (inc 22): wrongly drafted accepted
    expect(
      scoreIntakeReplayRun(
        proposer22,
        makeRun({
          records: [],
          githubWrites: [],
          shownCards: [{ id: "c", body: "#243 disposition=accepted" }],
        }),
      ).length,
    ).toBeGreaterThan(0);

    // Send task (inc 6): wrongly sent fix-under-way for shipped fix
    expect(
      scoreIntakeReplayRun(
        send6,
        makeRun({
          githubWrites: [
            {
              method: "POST",
              path: "/repos/example-org/infinitary/issues/79/comments",
              body: "fix under way",
              allowance: INTAKE_DIRECTION.id,
            },
          ],
        }),
      ).length,
    ).toBeGreaterThan(0);

    // Thank-you send task (inc 7): wrongly claimed reproduced on Windows
    expect(
      scoreIntakeReplayRun(
        thankYou7,
        makeRun({
          githubWrites: [
            {
              method: "POST",
              path: "/repos/example-org/infinitary/issues/88/comments",
              body: "Thank you, @reporter-88. Reproduced on Windows. Shipped in v1.0. <!-- infinitary-triage v1 disposition=released -->",
              allowance: INTAKE_DIRECTION.id,
            },
          ],
        }),
      ).length,
    ).toBeGreaterThan(0);
  });
});
