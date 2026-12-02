const GIB = 1024 ** 3;
const MINUTE = 60_000;
const HORIZON = 120 * MINUTE;
const LONG_WINDOW = 5 * MINUTE;
const MAX_GAP = 15_000;

export type DiskPoint = { at: number; freeBytes: number };

export class DiskRates {
  private readonly points: DiskPoint[] = [];

  observe(point: DiskPoint) {
    let last = this.points.at(-1);
    if (last && (point.at < last.at || point.at - last.at > MAX_GAP)) {
      this.points.length = 0;
      last = undefined;
    }
    if (last?.at === point.at) this.points.pop();
    this.points.push(point);
    while ((this.points[1]?.at ?? Infinity) <= point.at - LONG_WINDOW) {
      this.points.shift();
    }
    const drop = (windowMs: number) => {
      const target = point.at - windowMs;
      const next = this.points.findIndex((entry) => entry.at >= target);
      if (next < 0) return undefined;
      const after = this.points[next];
      if (!after) return undefined;
      if (after.at === target) return after.freeBytes - point.freeBytes;
      const before = this.points[next - 1];
      if (!before) return undefined;
      const weight = (target - before.at) / (after.at - before.at);
      return before.freeBytes + weight * (after.freeBytes - before.freeBytes) - point.freeBytes;
    };
    const short = drop(MINUTE);
    const long = drop(LONG_WINDOW);
    const low = point.freeBytes < 20 * GIB;
    const filling =
      long !== undefined &&
      short !== undefined &&
      long >= GIB &&
      short > 0 &&
      long * (HORIZON / LONG_WINDOW) >= point.freeBytes &&
      short * (HORIZON / MINUTE) >= point.freeBytes;
    return {
      state: filling
        ? ("filling" as const)
        : low
          ? ("low" as const)
          : long === undefined
            ? ("unknown" as const)
            : ("normal" as const),
      fallBytesPerMinute:
        filling || low
          ? Math.max(
              0,
              short ??
                (last && point.at > last.at
                  ? ((last.freeBytes - point.freeBytes) * MINUTE) / (point.at - last.at)
                  : 0),
            )
          : 0,
      needsBaseline: low && !last,
    };
  }
}
