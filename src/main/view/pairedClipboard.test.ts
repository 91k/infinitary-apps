import { afterEach, expect, it, vi } from "vitest";
import { PairedClipboard } from "./pairedClipboard";

afterEach(() => vi.useRealTimers());

// INF-7970 part 3: keep the requesting Mac's copy for 90 seconds, restarting the clock on the next copy.
it("clears the latest copy after its own 90 seconds", async () => {
  vi.useFakeTimers();
  const board = { held: null as string | null };
  const clipboard = new PairedClipboard(
    {
      concealed: true,
      write: async (value) => {
        board.held = value.toString("utf8");
        return true;
      },
      clear: async () => {
        board.held = null;
      },
    },
    () => {},
  );
  const first = "disposable-staging-deploy-token";
  const second = "disposable-release-deploy-token";
  await clipboard.write("staging-deploy-token", Buffer.from(first));
  await vi.advanceTimersByTimeAsync(89_999);
  expect(board.held).toBe(first);
  await clipboard.write("release-deploy-token", Buffer.from(second));
  await vi.advanceTimersByTimeAsync(89_999);
  expect(board.held).toBe(second);
  await vi.advanceTimersByTimeAsync(1);
  expect(board.held).toBeNull();
  expect(clipboard.copied).toBeUndefined();
});
