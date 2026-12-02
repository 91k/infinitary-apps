import { afterEach, test } from "vitest";
import { commands } from "vitest/browser";
import { pressUpdateNow } from "./letGoCard";

afterEach(async () => {
  await commands.letGoCardTrace("end");
});

/** This Mac's commit, which the match asks the computer to build (tests/helpers/letGoCardTrace.ts). */
const HOME_COMMIT = "a".repeat(40);

// INF-7992's approved plan: a computer's match to this Mac's source, started by
// itself, is let go at its save's limit, never cut, and its card's Update now
// retries it with no wait.
test("a let-go source match card's Update now, pressed, builds this Mac's commit there with no wait for its work", async () => {
  await pressUpdateNow("source", { before: [], after: [HOME_COMMIT] });
});
