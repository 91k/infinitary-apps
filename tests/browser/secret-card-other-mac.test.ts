import { expect, test } from "vitest";
import { commands } from "vitest/browser";
import type { SecretsView } from "../../src/shared/secrets";
import type { SecretUseCard } from "../helpers/browserProvided";

// Intent: INF-4207 piece 6 and DevicesTab.prompt.md: another Mac's window
// shows a use card cut down to what it offers - while it approves, only the
// line for Only this time; while it does not, no allow line at all, since its
// footer offers only Not now. INF-7339's plan, piece 4, added Allow for this
// task's line, which that window leaves out as a lasting allowance.
const use: SecretsView["uses"][number] = {
  request: "release-upload",
  state: "waiting",
  reason: "Upload the signed build for review",
  recipient: "/usr/bin/python3",
  secrets: [{ ref: "release-key", label: "App Store Connect key", version: 1, environment: "" }],
  facts: [{ name: "Program", value: "/usr/bin/python3" }],
  shortReadEligible: false,
  expires: 300_000,
};
const card: SecretUseCard = {
  use,
  ask: {
    task: "Upload the release build",
    run: {
      kind: "program",
      program: "/usr/bin/python3",
      argv: ["python3", "upload.py", "--beta"],
      cwd: "/workspace/release",
      env: { ASC_KEY: "release-key" },
    },
  },
  identities: [{ ref: "release-key", label: "App Store Connect key", environment: "" }],
};

async function shownLines(offers?: "once" | "none"): Promise<string[]> {
  const holder = document.createElement("div");
  holder.innerHTML = await commands.secretUseCardBody(card, offers);
  document.body.replaceChildren(holder);
  return [...holder.querySelectorAll<HTMLElement>("[data-secret-allow] dt")]
    .filter((line) => line.getClientRects().length > 0)
    .map((line) => line.textContent ?? "");
}

test("another Mac's window shows only the allow lines it offers", async () => {
  const all = await shownLines();
  expect(all).toHaveLength(3);
  expect(await shownLines("once")).toEqual(all.slice(0, 1));
  expect(await shownLines("none")).toEqual([]);
});
