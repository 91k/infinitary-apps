import { describe, expect, it } from "vitest";
import { giveFrontBack } from "./windowsFront";

// docs/card-overlay.md, "On Windows": as the panel goes, the window in front at the key gets the
// front back, only while that very window still exists under the same process.

/** A desktop of open windows by handle, each with the process that owns it, as user32 answers. */
function desktop(open: Record<number, number>) {
  const fronted: number[] = [];
  return {
    fronted,
    calls: {
      ownerOf: (window: number, pid: number[]) => {
        const owner = open[window];
        if (owner === undefined) return 0;
        pid[0] = owner;
        return 7;
      },
      setForeground: (window: number) => {
        fronted.push(window);
        return 1;
      },
    },
  };
}

describe("giveFrontBack", () => {
  it("puts the same window in front again", () => {
    const d = desktop({ 6699: 4120 });
    giveFrontBack({ window: 6699, pid: 4120 }, d.calls);
    expect(d.fronted).toEqual([6699]);
  });

  it("leaves a window that closed meanwhile gone", () => {
    const d = desktop({ 15437: 900 });
    giveFrontBack({ window: 6699, pid: 4120 }, d.calls);
    expect(d.fronted).toEqual([]);
  });

  it("leaves alone a handle Windows gave another process's window", () => {
    const d = desktop({ 6699: 5532 });
    giveFrontBack({ window: 6699, pid: 4120 }, d.calls);
    expect(d.fronted).toEqual([]);
  });
});
