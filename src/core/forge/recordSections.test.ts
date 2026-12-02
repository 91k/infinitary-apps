import type { LiveValidationSummary } from "@shared/liveValidationSummary";
import { describe, expect, it } from "vitest";
import {
  SHORT_VALIDATION_MANIFEST,
  writeShortValidationRunbook,
} from "../../../tests/helpers/cardSectionRunbook";
import { readCardSections, sectionDataRefusal } from "../runbooks/cardSections";
import {
  appCardSection,
  liveValidationData,
  liveValidationSection,
  type RecordSectionLookup,
  recordFallbackWords,
} from "./recordSections";

/**
 * INF-8259's approved plan, part 2: Live validation is the app's default
 * section, drawn from the host's validation record, and a runbook replaces
 * it by declaring the same id. Approvals and kept files stay private to the
 * card ("Private audit only; never published in forge Markdown").
 */
const SUMMARY: LiveValidationSummary = {
  label: "Demonstrated for this version",
  reason: "Every required scenario passed live on this version.",
  revision: 2,
  live: 1,
  total: 2,
  verdict: "go",
  head: "5ca2d466ee21f9733827383f23df81f3874e0d10",
  approvals: [
    { scenario: "Sign in with the test account", source: "Card “Use the test account”", runs: 3 },
  ],
  rows: [
    {
      id: "sign-in",
      action: "Sign in with the test account",
      result: "Passed live",
      reason: "The account page opened after sign in.",
      evidence: [
        {
          id: "e1",
          description: "Sign in transcript",
          digest: "a".repeat(64),
          bytes: 4_812,
          file: `ab12cd34-${"a".repeat(64)}.txt`,
        },
      ],
    },
    {
      id: "sign-out",
      action: "Sign out from the account menu",
      supplementary: true,
      result: "Not run",
      reason: "The account menu needs the next build.",
      evidence: [],
    },
  ],
};

function lookupOf(root: string): RecordSectionLookup {
  const [section] = readCardSections(root, SHORT_VALIDATION_MANIFEST);
  return (id) => (section?.declaration.id === id ? section : undefined);
}

describe("the Live validation section", () => {
  it("gives the app's default section data its own schema accepts", () => {
    const data = liveValidationData(SUMMARY);
    const own = appCardSection("live-validation");
    expect(sectionDataRefusal(own, data.card)).toBeUndefined();
    expect(sectionDataRefusal(own, data.markdown)).toBeUndefined();
    expect(own.declaration).toMatchObject({ place: "checked", order: 20 });
  });

  it("draws a runbook's replacement in place of the app's own, on the card and in the pull request", () => {
    const section = liveValidationSection(SUMMARY, lookupOf(writeShortValidationRunbook()));
    expect(section).toMatchObject({ id: "live-validation", title: "Scenarios run live" });
    expect(section.card).toBe(
      "<section data-short-validation><p><strong>Scenarios run live</strong> · Demonstrated for this version</p><ul><li>Sign in with the test account: Passed live</li><li>Sign out from the account menu: Not run</li></ul><ul><li>Approved: Card “Use the test account”</li></ul></section>",
    );
    expect(section.markdown).toBe(
      "**Scenarios run live** · Demonstrated for this version\n\n- Sign in with the test account: Passed live\n- Sign out from the account menu: Not run",
    );
  });

  it("publishes no approval and no kept file, whatever the replacement's pull request template draws", () => {
    const root = writeShortValidationRunbook({
      "sections/validation.pull-request.md":
        "{{#approvals}}Approved: {{source}}{{/approvals}}{{#rows}}{{#evidence}}File: {{description}}{{/evidence}}{{/rows}}\n",
    });
    const section = liveValidationSection(SUMMARY, lookupOf(root));
    expect(section.markdown).toBe("");
    expect(section.card).toContain("Approved: Card “Use the test account”");
  });

  it("keeps a replacement that opens a kept transcript in the log reader, as the app's own does", () => {
    const root = writeShortValidationRunbook({
      "sections/validation.card.html":
        '<section data-short-validation>{{#rows}}{{#evidence}}{{#log}}<button type="button" data-inf-log="{{url}}" data-inf-log-bytes="{{bytes}}">{{description}}</button>{{/log}}{{/evidence}}{{/rows}}</section>\n',
    });
    expect(liveValidationSection(SUMMARY, lookupOf(root)).card).toBe(
      `<section data-short-validation><button type="button" data-inf-log="app-frame://logs/ab12cd34-${"a".repeat(64)}.txt" data-inf-log-bytes="4812">Sign in transcript</button></section>`,
    );
  });

  it("draws the app's own when the replacement's schema refuses the record or its card holds a field", () => {
    const own = liveValidationSection(SUMMARY);
    expect(own.card).toMatch(/^<section data-live-validation>/);
    const refusing = writeShortValidationRunbook({
      "sections/validation.schema.json": JSON.stringify({
        type: "object",
        required: ["score"],
        properties: { score: { type: "integer" } },
      }),
    });
    const field = writeShortValidationRunbook({
      "sections/validation.card.html":
        '<section><p>{{label}}</p><input name="again" value="Run again"></section>\n',
    });
    for (const root of [refusing, field])
      expect(liveValidationSection(SUMMARY, lookupOf(root))).toEqual(own);
  });

  it("says why a replacement falls back, so the crewmate can report it (the captain's choice on the review)", () => {
    const field = writeShortValidationRunbook({
      "sections/validation.card.html":
        '<section><p>{{label}}</p><input name="again" value="Run again"></section>\n',
    });
    expect(recordFallbackWords({ liveValidation: SUMMARY }, lookupOf(field))).toBe(
      "The runbook's Scenarios run live section cannot draw this change's record, so its merge card and pull request show the app's own: the part is pictures and words only, with no question, field or button; the merge card's one answer is the app's merge action. Report this to the first mate; the runbook's files need the fix.",
    );
    const refusing = writeShortValidationRunbook({
      "sections/validation.schema.json": JSON.stringify({
        type: "object",
        required: ["score"],
        properties: { score: { type: "integer" } },
      }),
    });
    expect(recordFallbackWords({ liveValidation: SUMMARY }, lookupOf(refusing))).toBe(
      "The runbook's Scenarios run live section cannot draw this change's record, so its merge card and pull request show the app's own: the Scenarios run live section's data does not match sections/validation.schema.json: at score, expected number, received undefined. Report this to the first mate; the runbook's files need the fix.",
    );
    expect(
      recordFallbackWords({ liveValidation: SUMMARY }, lookupOf(writeShortValidationRunbook())),
    ).toBeUndefined();
  });
});
