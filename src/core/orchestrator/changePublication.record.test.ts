import { describe, expect, it, vi } from "vitest";
import { noSurfaceProof } from "../../../tests/helpers/liveValidation";
import { original, saved } from "../../../tests/helpers/savedStory";
import { seedDelivery } from "../../../tests/helpers/taskDelivery";
import { NO_MISTAKES_ATTESTATION_PREFIX, NO_MISTAKES_SIGNATURE } from "../forge";

// Integration cohort (docs/test-cohorts.md): real git at the run's own
// priority, the slowest test (the first, which loads the file's modules)
// 1.44 s at its fastest of five Mac runs, so five times fits vitest's 5 s
// default and the file sets no budget.

// This file chains real git and is not about the utility-QoS clamp, so what
// the product spawns runs at this run's own priority (tests/helpers/unclampedQos.ts).
vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

// The review record at the end of a published story (docs/forge.md, "No-mistakes' attestation").
describe("the review record at the end of a published story", () => {
  // INF-1793, the captain: "it's my intended design to have infinitary's careful rigor be counted
  // as no-mistakes in those PR enforcements". Since INF-1876 the records decide, not the care's
  // name: a passed review and accepted live proof at the version write the lines at any care.
  // INF-7476, the captain's answer A: "Only where the project's checks read it, with no new
  // setting"; a crewmate asks for it where a failed check kept outside those files reads it.
  it.each([
    ["reviewed", true, undefined, true],
    ["standard", true, undefined, true],
    ["reviewed", false, undefined, false],
    ["reviewed", false, true, true],
  ] as const)(
    "INF-1793: a %s story, checks naming the record %s and a crewmate's ask %s, carries no-mistakes' attestation: %s",
    async (rigor, checksRead, record, carried) => {
      const at = await saved();
      at.tasks.placement.setDevice("ab12cd34", null);
      at.repos.configure(at.tasks.get("ab12cd34")!.repoId!, { rigor });
      at.forge.checksReadRecord = async () => checksRead;
      seedDelivery(at.tasks, "ab12cd34", {
        reviewVerdict: "pass",
        reviewSha: original,
        liveValidation: noSurfaceProof(original),
      });
      const title = "fix: explain the publication recovery";
      at.tasks.delivery.updateChangePresentation("ab12cd34", (current) => ({
        ...current!,
        revisions: [...current!.revisions, { ...at.story, revision: 2, title }],
      }));
      const ask = record ? { record } : {};
      await at.service.publication.open("ab12cd34", { title, presentation: 2, ...ask });
      const body = at.forge.change?.body ?? "";
      expect(at.tasks.delivery.changePresentation("ab12cd34")?.published?.revision).toBe(2);
      expect(body).not.toContain("infinitary-story");
      expect(body.includes(NO_MISTAKES_SIGNATURE)).toBe(carried);
      const start =
        body.indexOf(NO_MISTAKES_ATTESTATION_PREFIX) + NO_MISTAKES_ATTESTATION_PREFIX.length;
      expect(start >= NO_MISTAKES_ATTESTATION_PREFIX.length).toBe(carried);
      if (!carried) return;
      expect(JSON.parse(body.slice(start, body.indexOf(" -->", start)))).toEqual({
        head_sha: original,
        steps: [
          { step: "review", status: "completed" },
          { step: "test", status: "completed" },
          { step: "document", status: "completed" },
        ],
        producer: "infinitary",
      });
    },
  );
});
