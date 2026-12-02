import { afterEach, test } from "vitest";
import { commands } from "vitest/browser";
import { pressUpdateNow } from "./letGoCard";

afterEach(async () => {
  await commands.letGoCardTrace("end");
});

// INF-7992's approved plan: a computer's update by itself to this Mac's release is
// let go at its save's limit, never cut, and its card's Update now retries it with no wait.
test("a let-go release card's Update now, pressed, replaces that computer's copy with no wait for its work", async () => {
  await pressUpdateNow("release", { before: "the copy it kept", after: "the home's own copy" });
});
