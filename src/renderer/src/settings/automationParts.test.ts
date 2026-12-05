import { inLanguage } from "@shared/i18n/current";
import { describe, expect, it } from "vitest";
import { listenableOf } from "./automationParts";

// The release event's row as the core lists it, its labels in English for the agents
// (src/core/integrations/providers/githubReleases.ts).
const RELEASE_EVENT = {
  name: "release_published",
  label: "A release is published",
  every: 5,
  filters: [
    { name: "repository", label: "Repository (owner/name)" },
    { name: "at_least", label: "Lowest version (empty for any new release)" },
  ],
};

// AGENTS.md, "Every change", item 2: every word a person reads is in the catalog with all its
// translations; a GitHub Enterprise row tells GitHub's events under its own id.
describe("the When choice's release event", () => {
  it.each([
    { id: "github", kind: "github", name: "GitHub" },
    { id: "github-enterprise", kind: "github-enterprise", name: "GitHub Enterprise" },
  ])("speaks the person's language on a $kind row", (row) => {
    const [event] = inLanguage("de", () => listenableOf([{ ...row, events: [RELEASE_EVENT] }]));
    expect(event?.value).toBe(`${row.id}/release_published`);
    expect(event?.label).toContain("Ein Release wird veröffentlicht");
    expect(event?.filters?.map((field) => field.label)).toEqual([
      "Repository (Besitzer/Name)",
      "Niedrigste Version (leer für jedes neue Release)",
    ]);
  });
});
