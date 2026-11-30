/**
 * A message that reaches a crewmate while its waiting client exits starts
 * no second client until the first has exited (docs/claude-client.md, "A
 * waiting client lets go"): both would hold the account's store and write
 * the same transcript. The client here keeps running after its input ends,
 * so the test decides when it exits.
 */
import { afterEach, expect, it, vi } from "vitest";
import { codingSpec } from "../../../tests/helpers/codingSession";
import {
  scriptedClaudeFactory,
  scriptedClaudeQuery,
  scriptedRecordsFlushed,
} from "../../../tests/helpers/scriptedClaudeQuery";

afterEach(scriptedRecordsFlushed);

it("starts the next client only once the one letting go has exited", async () => {
  const { factory, attachments } = scriptedClaudeQuery({
    onInput: (message, emit) => {
      emit({ type: "system", subtype: "session_state_changed", state: "running" });
      emit({ type: "user", isReplay: true, uuid: message.uuid, message: message.message });
      emit({ type: "result", subtype: "success", is_error: false, result: "Done." });
      emit({ type: "system", subtype: "session_state_changed", state: "idle" });
    },
    ignoresEndOfInput: true,
  });
  const session = await scriptedClaudeFactory({
    configDir: "/accounts/idle-reattach-order",
    query: factory,
  }).open(codingSpec({ binding: { backend: "claude", accountId: "claude" }, cwd: "/worktree" }));
  try {
    await session.prompt("Count the port hatch rivets.");
    const exiting = session.detach();
    const next = session.prompt("Count the keel rivets.");
    // Nothing announces a client that did not start: a short window shows none does.
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(attachments).toHaveLength(1);

    attachments[0]?.end();
    await exiting;
    await next;
    expect(attachments).toHaveLength(2);
    await vi.waitFor(() =>
      expect(attachments[1]?.inputs.map((input) => input.message.content)).toEqual([
        "Count the keel rivets.",
      ]),
    );
  } finally {
    for (const attachment of attachments) attachment.end();
    session.dispose();
    await session.closed();
  }
});
