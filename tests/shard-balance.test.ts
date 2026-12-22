import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import type { TestSpecification } from "vitest/node";
import { balanceShards, REACH_TIMINGS_FILE, readShardTimings } from "../scripts/shard-balance.ts";
import { timingsFromReports } from "../scripts/shard-timings.ts";
import TimeBalancedSequencer from "./helpers/timeBalancedSequencer.ts";

// INF-2674, the captain: "split main's unit tests into groups by measured
// time instead of by file name". The fixture is the committed record of
// measured times, the one the unit groups are balanced by.
const timings = readShardTimings();
const files = Object.keys(timings);
const total = (group: string[]) => group.reduce((sum, file) => sum + (timings[file] ?? 0), 0);

describe("balanceShards", () => {
  it("puts every file in exactly one group", () => {
    const groups = balanceShards(files, 3, timings);
    expect(groups.flat().toSorted()).toEqual(files.toSorted());
  });

  it("gives the groups about the same measured time", () => {
    const times = balanceShards(files, 3, timings).map(total);
    // The longest file bounds how even greedy packing can be.
    const slowest = Math.max(...Object.values(timings));
    expect(Math.max(...times) - Math.min(...times)).toBeLessThanOrEqual(slowest);
  });

  it("splits identically on every machine, whatever order it lists the files", () => {
    expect(balanceShards(files.toReversed(), 3, timings)).toEqual(balanceShards(files, 3, timings));
  });

  // INF-2987: a group whose job has other work takes fewer files.
  it("gives a group with a head start that much less time", () => {
    const headStart = Math.max(...Object.values(timings)) * 2;
    const groups = balanceShards(files, 3, timings, [headStart]);
    expect(groups.flat().toSorted()).toEqual(files.toSorted());
    const ends = groups.map((group, index) => total(group) + (index === 0 ? headStart : 0));
    const slowest = Math.max(...Object.values(timings));
    expect(Math.max(...ends) - Math.min(...ends)).toBeLessThanOrEqual(slowest);
    expect(total(groups[0] ?? [])).toBeLessThan(
      Math.min(total(groups[1] ?? []), total(groups[2] ?? [])),
    );
  });

  it("weighs a file with no measured time like a typical file", () => {
    const groups = balanceShards([...files, "src/newest.test.ts"], 3, timings);
    expect(groups.flat()).toContain("src/newest.test.ts");
    expect(groups.flat()).toHaveLength(files.length + 1);
  });
});

describe("timingsFromReports", () => {
  it("keeps each file's longest measured time, by path from the repository root", () => {
    const root = fileURLToPath(new URL("..", import.meta.url));
    const result = timingsFromReports([
      {
        testResults: [
          { name: `${root}tests/shard-balance.test.ts`, startTime: 1000, endTime: 3500 },
        ],
      },
      {
        testResults: [{ name: `${root}tests/shard-balance.test.ts`, startTime: 0, endTime: 9000 }],
      },
    ]);
    expect(result).toEqual({ "tests/shard-balance.test.ts": 9 });
  });

  // INF-5493: main's Linux test groups check out the repository in a folder
  // nested inside the machine's own checkout, so a report downloaded from one
  // names each file by that path, on this computer or under the branch
  // check's own checkout alike; the record names it from this repository's
  // root, and drops a file the repository no longer has.
  it("names a downloaded report's files from the repository root", () => {
    const checkout =
      "/home/runner/work/infinitary-apps/infinitary-apps/Application Support/firstmate";
    const result = timingsFromReports([
      {
        testResults: [
          { name: `${checkout}/tests/shard-balance.test.ts`, startTime: 0, endTime: 1500 },
          { name: `${checkout}/tests/no-longer-here.test.ts`, startTime: 0, endTime: 1500 },
        ],
      },
    ]);
    expect(result).toEqual({ "tests/shard-balance.test.ts": 1.5 });
  });
});

// INF-9365's velocity review, the captain's pick "Split the browser tests into
// three jobs beside the others": the three groups split the browser files by
// their measured times, so no group runs far past the others. The fixture is
// the committed record's browser files.
describe("TimeBalancedSequencer", () => {
  const root = fileURLToPath(new URL("..", import.meta.url));
  const reach = readShardTimings(REACH_TIMINGS_FILE);
  const browserFiles = Object.keys(reach).filter((file) => file.startsWith("tests/browser/"));
  const group = (index: number) =>
    new TimeBalancedSequencer({
      config: { root, shard: { index, count: 3 } },
    } as ConstructorParameters<typeof TimeBalancedSequencer>[0]).shard(
      browserFiles.map((file) => ({
        moduleId: join(root, file),
        project: { name: "browser (chromium)", config: { browser: { enabled: true } } },
      })) as unknown as TestSpecification[],
    );

  it("splits a run of browser files alone into groups of about the same measured time", async () => {
    const groups = (await Promise.all([1, 2, 3].map(group))).map((specs) =>
      specs.map((spec) => spec.moduleId.slice(root.length)),
    );
    expect(groups.flat().toSorted()).toEqual(browserFiles.toSorted());
    const times = groups.map((files) => files.reduce((sum, file) => sum + (reach[file] ?? 0), 0));
    const slowest = Math.max(...browserFiles.map((file) => reach[file] ?? 0));
    expect(Math.max(...times) - Math.min(...times)).toBeLessThanOrEqual(slowest);
  });
});
