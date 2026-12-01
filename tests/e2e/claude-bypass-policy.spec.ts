import { chmodSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import * as m from "../../src/shared/i18n/messages.generated";
import { scratchDir } from "../helpers/scratchDirs";
import { launchClaudeSeat, say } from "./claudeSeat";
import { cardBody } from "./frames";
import type { LaunchedApp } from "./launch";
import { sdkBundledClaudeClient } from "./mockClaudeClient";
import { ANSWER_PROMPT_MARKER, MOCK_ANSWER_TITLE, startMockProvider } from "./mockProvider";
import { closeOpenCards, showCard } from "./stack";

/** INF-7967, started by the captain from INF-7962's answer: under a Claude Code policy that turns
 * permission bypass off, the first mate's own tools still run and one note names the policy.
 * Fixture: the SDK's own client boxed as the first mate's seat, handed the policy through its own
 * `--managed-settings` flag, the way an administrator's managed settings reach it; dummy
 * subscription, isolated HOME/userData and loopback provider.
 * Completion: the first mate's answer card arrives, the note is up once, and after it is put away
 * the next answer brings no second note.
 * Prerequisites: Electron and the SDK's client on macOS/Linux; no shared resources or real sign-in.
 */

const BYPASS_OFF = JSON.stringify({ permissions: { disableBypassPermissionsMode: "disable" } });

/** The SDK's own client, started under a policy that turns permission bypass off. */
function policyClient(): string {
  const path = join(scratchDir("infinitary-claude-policy-client-"), "claude");
  writeFileSync(
    path,
    `#!/bin/sh\nexec '${sdkBundledClaudeClient()}' --managed-settings '${BYPASS_OFF}' "$@"\n`,
  );
  chmodSync(path, 0o755);
  return path;
}

test("a Claude first mate under a policy without permission bypass answers, and the note goes up once", async () => {
  const mockProvider = await startMockProvider();
  let launched: LaunchedApp | undefined;
  try {
    launched = await launchClaudeSeat({ mockProvider, client: policyClient() });
    const { page } = launched;
    const open = async (title: string) =>
      (await page.evaluate(() => window.infinitary.cards.list())).filter(
        (card) => card.title === title,
      ).length;
    const note = m.cardClaudeBypassTitle();

    await say(page, `hello ${ANSWER_PROMPT_MARKER}`);
    // The answer card is the first mate's own tool call: it ran without a yes.
    await expect.poll(() => open(MOCK_ANSWER_TITLE), { timeout: 45_000 }).toBe(1);
    await expect.poll(() => open(note)).toBe(1);
    await showCard(page, note);
    await expect(cardBody(page, note).getByText("mcp__infinitary", { exact: true })).toBeVisible();

    await closeOpenCards(page);
    await expect.poll(() => open(note)).toBe(0);
    await say(page, `hello again ${ANSWER_PROMPT_MARKER}`);
    await expect.poll(() => open(MOCK_ANSWER_TITLE), { timeout: 45_000 }).toBe(1);
    expect(await open(note)).toBe(0);
  } finally {
    await launched?.close();
    await mockProvider.close();
  }
});
