import { expect, it } from "vitest";
import { connectClient } from "../../../tests/helpers/connectionClient";
import { home } from "../../../tests/helpers/connectionHome";
import { SECRETS_FROM_A_VIEW, SIGNED_SECRET_REMOVALS } from "../secrets/fromAWindow";

it("offers a Secrets removal handoff only while the paired Mac can answer it", async () => {
  // The signed-removals plan asks an enrolled Mac to answer, not an older window of that Mac.
  const at = await home();
  const grant = await at.join("view", "MacBook Air");
  const supportsRemoval = () =>
    at.connection.viewSupports?.(grant.deviceId, SIGNED_SECRET_REMOVALS);

  const older = await connectClient(grant, { changes: [SECRETS_FROM_A_VIEW] });
  expect(supportsRemoval()).toBe(false);
  const newer = await connectClient(grant, {
    changes: [SECRETS_FROM_A_VIEW, SIGNED_SECRET_REMOVALS],
  });
  expect(supportsRemoval()).toBe(true);
  const refreshed: (boolean | undefined)[] = [];
  const stop = at.events.subscribe((channel) => {
    if (channel === "inf:secrets:changed") refreshed.push(supportsRemoval());
  });
  await newer.close();
  await expect.poll(() => refreshed).toEqual([false]);
  expect(at.connection.welcomedNow().views).toEqual([grant.deviceId]);
  stop();
  await older.close();
});
