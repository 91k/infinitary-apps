import { relative } from "node:path";
import { BaseSequencer, type TestSpecification } from "vitest/node";
import {
  balanceShards,
  REACH_TIMINGS_FILE,
  readShardTimings,
} from "../../scripts/shard-balance.ts";

/**
 * vitest's --shard, balanced by each file's measured time (INF-2674).
 *
 * A run with measured files (the unit groups) gives each group about the same
 * time; a file missing from the record weighs a typical file until
 * scripts/shard-timings.ts measures it. A run of browser files alone (the
 * branch check's three browser groups) is balanced by their times in the
 * reach record, since a split by path hash left one group twice another's
 * measured time (INF-9365). A run whose files have no measured time at all
 * (the integration and probe groups) keeps vitest's own split by path hash.
 */
export default class TimeBalancedSequencer extends BaseSequencer {
  override async shard(files: TestSpecification[]): Promise<TestSpecification[]> {
    // A browser project's files carry its instance's name, such as
    // "browser (chromium)", so the project is read from its config.
    const browser = files.length > 0 && files.every((spec) => spec.project.config.browser.enabled);
    const timings = readShardTimings(browser ? REACH_TIMINGS_FILE : undefined);
    const root = this.ctx.config.root;
    const pathOf = (spec: TestSpecification) => relative(root, spec.moduleId);
    if (!files.some((spec) => pathOf(spec) in timings)) return super.shard(files);
    const { index, count } = this.ctx.config.shard ?? { index: 1, count: 1 };
    const mine = new Set(balanceShards(files.map(pathOf), count, timings)[index - 1]);
    return files.filter((spec) => mine.has(pathOf(spec)));
  }
}
