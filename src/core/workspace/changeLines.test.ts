import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { appPathsFor } from "../paths";
import { git } from "./git";
import { WorkspaceService } from "./workspaceService";

vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

it("counts only the net edits above the batch version the offered change rebuilt on (INF-8062 finding 3)", async () => {
  const workspace = new WorkspaceService(appPathsFor(scratchDir("infinitary-change-lines-")));
  const repo = await workspace.ensureDefaultRepo();
  const commit = async (title: string) => {
    await git(repo, ["add", "--all"]);
    await git(repo, ["commit", "-m", title]);
    return git(repo, ["rev-parse", "HEAD"]);
  };
  await git(repo, ["switch", "-c", "infinitary-batch/exports"]);
  writeFileSync(join(repo, "dates.csv"), "month,total\nNovember,47\n");
  const earlierBatch = await commit("feat(export): add month totals");
  writeFileSync(join(repo, "export.yml"), "format: csv\ndecimal: point\n");
  const batch = await commit("feat(export): describe the export format");
  await git(repo, ["switch", "-c", "inf/dates-export"]);
  writeFileSync(join(repo, "dates.csv"), "month,total\nNovember,47\nDecember,51\n");
  const approvedPart = await commit("feat(export): add December totals");
  writeFileSync(join(repo, "export.yml"), "format: csv\ndecimal: comma\n");
  const offered = await commit("fix(export): use comma decimals");

  await git(repo, ["switch", "infinitary-batch/exports"]);
  writeFileSync(join(repo, "legend.csv"), "month,label\nNovember,Nov\nDecember,Dec\n");
  const laterBatch = await commit("feat(export): add a month legend");

  expect(
    await workspace.changeLines(repo, offered, undefined, undefined, [
      laterBatch,
      earlierBatch,
      batch,
    ]),
  ).toEqual({ base: batch, added: 2, deleted: 1 });

  expect(await workspace.changeLines(repo, offered, approvedPart, undefined, [batch])).toEqual({
    base: approvedPart,
    added: 1,
    deleted: 1,
  });
});
