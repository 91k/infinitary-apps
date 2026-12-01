import { expect, it, vi } from "vitest";
import { disposableCustody } from "../../../tests/helpers/disposableCustody";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { RootKeys, sha256 } from "./custody";
import { type JournalSnapshot, UseJournal } from "./journal";
import { ProtectedSecrets } from "./protected";
import { SecretsSettings } from "./settings";

// INF-8155: a Settings view projects a completed use from the one journal read it already needs.
it("fills restored receipts from one history read for the whole Secrets view", async () => {
  const dir = scratchDir("secrets-receipt-history-");
  const custody = disposableCustody();
  const opened = await RootKeys.open(custody, { initialize: true, hasRecords: false });
  if (typeof opened === "string") throw new Error(opened);
  const at = Date.parse("2026-12-01T12:00:00Z");
  const operations = [
    {
      request: "req-calendar-events",
      reason: "Read the planning calendar",
      program: "/usr/bin/calendar-reader",
    },
    {
      request: "req-project-reviews",
      reason: "Read open project reviews",
      program: "/usr/bin/review-reader",
    },
  ];
  const entries: JournalSnapshot["entries"] = operations.flatMap(
    ({ request, reason, program }, index) => {
      const requestedAt = at + index * 60_000;
      return [
        {
          at: requestedAt,
          entry: {
            kind: "requested",
            request,
            reason,
            program,
            intent: `intent-${request}`,
            inputDigest: sha256(request),
            digest: sha256(`checked ${request}`),
            secrets: ["project-read-token"],
            rule: "ask",
          },
        },
        { at: requestedAt + 1_000, entry: { kind: "approved", request, method: "local" } },
        { at: requestedAt + 2_000, entry: { kind: "consumed", request } },
        { at: requestedAt + 3_000, entry: { kind: "completed", request, exitCode: 0 } },
      ];
    },
  );
  await UseJournal.restore(dir, opened, { entries, recovered: [] });
  opened.destroy();
  const protectedOwner = await ProtectedSecrets.open({
    dir,
    custody,
    environment: () => ({}),
    authentication: { available: async () => false, confirm: async () => false },
  });
  const settings = new SecretsSettings({
    open: async () => protectedOwner,
    raise: () => {},
    withdraw: () => {},
    changed: () => {},
  });
  const history = vi.spyOn(protectedOwner, "history");
  const view = await settings.view();
  expect(
    view.uses.map(({ request, reason, recipient }) => ({ request, reason, recipient })),
  ).toEqual(
    operations.map(({ request, reason, program }) => ({ request, reason, recipient: program })),
  );
  expect(history).toHaveBeenCalledTimes(1);
});
