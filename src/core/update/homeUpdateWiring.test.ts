import { describe, expect, it } from "vitest";
import { wiredHomeUpdates } from "../../../tests/helpers/homeUpdateWired";

// INF-7992's approved plan: a paired view's Update now, pressed once the
// update was let go, reaches the window beside this Mac's first mate as an
// install that waits for nothing, and a plain Update asks as it always has.
describe("a paired view's update of this Mac", () => {
  it("asks the window beside it to install with no wait on Update now", async () => {
    const { handlers, installs } = wiredHomeUpdates();
    await handlers["inf:home-update:install"]({ now: true });
    expect(installs()).toEqual([{ kind: "update", step: "install", now: true }]);
  });

  it("asks the window to install as before on a plain Update", async () => {
    const { handlers, installs } = wiredHomeUpdates();
    await handlers["inf:home-update:install"]();
    expect(installs()).toEqual([{ kind: "update", step: "install" }]);
  });
});
