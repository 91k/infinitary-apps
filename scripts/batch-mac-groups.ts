import { APPLICATION_SUITES } from "../tests/e2e/lanes.ts";
import type { JourneyTimings } from "./journey-groups.ts";
import { fileWeights } from "./shard-balance.ts";

/** Each batch job computes the entire deal, including on a retry of just one group. */
export function batchMacGroup(
  lane: string,
  parallelFiles: readonly string[],
  timings: JourneyTimings,
): string[] {
  const application = new Set(APPLICATION_SUITES.map((pattern) => pattern.replace("**/", "tests/e2e/")));
  const files = parallelFiles.filter((file) => application.has(file));
  const hosted = fileWeights(files, timings.macHosted);
  const split = fileWeights(files, timings.mac);
  const groups = ["parallel-1", "parallel-2", "parallel-3", "parallel-4", "mac"].map((name) => {
    const onSplit = name === "mac" || name === "parallel-4";
    const own = (onSplit ? timings.macJobs : timings.macHostedJobs)[name === "mac" ? "mac" : "parallel"];
    if (own === undefined) throw new Error(`No measured time outside journeys for ${name}`);
    return { name, end: own, weights: onSplit ? split : hosted, files: [] as string[] };
  });
  const target = groups.find((group) => group.name === lane);
  if (!target) throw new Error(`Unknown batch Mac group: ${lane}`);
  // Deal the costliest hosted files first. Compare finish times, not current loads:
  // the same file can take different amounts of time on the two machines.
  const longestFirst = [...hosted].sort(([a, aw], [b, bw]) => bw - aw || (a < b ? -1 : a > b ? 1 : 0));
  for (const [file] of longestFirst) {
    const finish = (group: (typeof groups)[number]) => group.end + group.weights.get(file)!;
    const first = groups.reduce((a, b) => finish(a) <= finish(b) ? a : b);
    first.end = finish(first);
    first.files.push(file);
  }
  return target.files;
}
