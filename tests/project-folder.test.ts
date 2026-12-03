import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";
import { type ProjectFileBlob, parseProjectFolder } from "../src/shared/projectFiles";

// The Outside intake rule lives in this repository's own `.infinitary` folder
// (INF-8221's approved plan, part intake-rule-in-file; docs/outside-intake.md,
// "The rule"). A fault in its files holds the rule back on its last applied
// text, so the folder as committed parses with none, and the rule keeps the
// times the page names.

const ROOT = join(__dirname, "..");
const FOLDER = join(ROOT, ".infinitary");

function folderFiles(): Map<string, ProjectFileBlob> {
  const entries = readdirSync(FOLDER, { recursive: true, withFileTypes: true });
  return new Map(
    entries
      .filter((entry) => entry.isFile())
      .map((entry) => {
        const path = join(entry.parentPath, entry.name);
        return [relative(ROOT, path), { text: readFileSync(path, "utf8") }];
      }),
  );
}

describe("this repository's project files", () => {
  it("declare the Outside intake rule with no fault", () => {
    const parsed = parseProjectFolder(folderFiles(), { zone: "UTC" });
    expect(parsed.faults).toEqual([]);
    const intake = parsed.rules.get("outside-intake");
    expect(intake && "rule" in intake ? intake.rule.name : intake).toBe("Outside intake");
    expect(intake && "rule" in intake ? intake.rule.spec : undefined).toEqual({
      kind: "daily",
      hour: 8,
      minute: 0,
      alsoAt: [
        { hour: 10, minute: 30 },
        { hour: 13, minute: 0 },
        { hour: 15, minute: 30 },
        { hour: 18, minute: 0 },
        { hour: 20, minute: 30 },
      ],
      timeZone: "America/Los_Angeles",
    });
    expect([...parsed.rules.keys()]).toEqual(["outside-intake"]);
  });
});
