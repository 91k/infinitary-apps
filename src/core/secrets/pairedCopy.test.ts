import { generateKeyPairSync, sign } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { disposableCustody } from "../../../tests/helpers/disposableCustody";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { hostEnv } from "../hostEnv";
import { decisionMessage } from "./approvals";
import { ProtectedSecrets } from "./protected";
import { SecretVault } from "./vault";

const ref = "staging-deploy-token";
const value = "disposable-staging-deploy-token";
const label = "Staging deploy token";

function enrolled(name: string) {
  const keys = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const device = {
    device: `${name}-key`,
    paired: `${name}-window`,
    label: name,
    generation: 2,
    publicKey: keys.publicKey.export({ format: "der", type: "spki" }).toString("base64"),
  };
  return { device, privateKey: keys.privateKey };
}

async function setup() {
  let now = Date.now();
  const dir = scratchDir("paired-copy-");
  const custody = disposableCustody();
  const owner = await ProtectedSecrets.open({
    dir,
    custody,
    initialize: true,
    now: () => now,
    environment: hostEnv,
    authentication: { available: async () => true, confirm: async () => true },
  });
  const mac = enrolled("Travel Mac");
  const other = enrolled("Planning Mac");
  async function saveDevices(devices: (typeof mac.device)[]) {
    const proposed = owner.proposeAuthority({ rules: [], devices });
    if (!proposed) throw new Error("Expected open Secrets authority");
    const proof = await owner.confirmAuthority(
      proposed.digest,
      now + 1_000,
      "Save enrolled devices",
    );
    expect(await owner.saveAuthority(proposed.authority, proof)).toBe("stored");
  }
  await saveDevices([mac.device, other.device]);
  const entry = await owner.putSecret(ref, label, Buffer.from(value), { discoverable: true });
  if (!entry) throw new Error("Expected a saved staging deploy token");
  const row = { ref, version: entry.version, revision: entry.revision };
  const start = async (paired = mac.device.paired) => {
    const result = await owner.pairedCopy(paired, row);
    if (result.state !== "confirm") throw new Error(`Expected a challenge, got ${result.state}`);
    return result;
  };
  function signed(
    challenge: Awaited<ReturnType<typeof start>>,
    signer = mac,
    generation = signer.device.generation,
  ) {
    const device = signer.device.device;
    return {
      kind: "remote" as const,
      device,
      generation,
      nonce: challenge.nonce,
      signature: sign(
        "sha256",
        Buffer.from(decisionMessage({ ...challenge, device, generation })),
        signer.privateKey,
      ).toString("base64"),
    };
  }
  return {
    owner,
    dir,
    row,
    mac,
    other,
    start,
    signed,
    saveDevices,
    advance: (ms: number) => {
      now += ms;
    },
    reopen: () => ProtectedSecrets.open({ dir, custody, environment: hostEnv }),
  };
}

// INF-7970 part 3: only the current key for the requesting pair releases the exact version once.
it("releases one copy and records the enrolled computer without exposing it to other pairs", async () => {
  const f = await setup();
  const challenge = await f.start();
  const proof = f.signed(challenge);
  expect(await f.owner.pairedCopy(f.other.device.paired, { ...f.row, proof })).toEqual({
    state: "refused",
  });
  expect(
    await f.owner.pairedCopy(f.mac.device.paired, {
      ...f.row,
      proof: f.signed(challenge, f.other),
    }),
  ).toEqual({ state: "refused" });
  expect(
    await f.owner.pairedCopy(f.mac.device.paired, {
      ...f.row,
      proof: f.signed(challenge, f.mac, 1),
    }),
  ).toEqual({ state: "refused" });
  expect(f.owner.history()).toEqual([]);
  const replies = await Promise.all(
    [1, 2].map(() => f.owner.pairedCopy(f.mac.device.paired, { ...f.row, proof })),
  );
  expect(replies).toEqual([
    { state: "copied", value: Buffer.from(value).toString("base64") },
    { state: "refused" },
  ]);
  expect((await f.reopen()).history()).toMatchObject([
    { copied: true, computer: f.mac.device.label, approval: "remote", state: "completed" },
  ]);
});

it("withholds the value after expiry, replacement or removal of the signing device", async () => {
  const f = await setup();
  const initial = await f.start();
  f.advance(300_000);
  const send = (challenge: Awaited<ReturnType<typeof f.start>>) =>
    f.owner.pairedCopy(f.mac.device.paired, { ...f.row, proof: f.signed(challenge) });
  expect(await send(initial)).toEqual({ state: "refused" });
  const revoked = await f.start();
  await f.saveDevices([f.other.device]);
  expect(await send(revoked)).toEqual({ state: "refused" });
  const stale = await f.start(f.other.device.paired);
  const current = await f.owner.putSecret(ref, label, Buffer.from("rotated-staging-deploy-token"));
  if (!current) throw new Error("Expected the rotated deployment token");
  expect(
    await f.owner.pairedCopy(f.other.device.paired, { ...f.row, proof: f.signed(stale, f.other) }),
  ).toEqual({ state: "changed" });
  expect(
    await f.owner.pairedCopy(f.other.device.paired, {
      ref,
      version: current.version,
      revision: current.revision,
      proof: f.signed(stale, f.other),
    }),
  ).toEqual({ state: "refused" });
  expect(f.owner.history()).toEqual([]);
});

// INF-7970 requires a durable journal before the protected value crosses the connection.
it("withholds the value when the journal cannot be written", async () => {
  const f = await setup();
  const challenge = await f.start();
  await mkdir(join(f.dir, "history.jsonl"));
  using delivery = vi.spyOn(SecretVault.prototype, "open");
  expect(
    await f.owner.pairedCopy(f.mac.device.paired, { ...f.row, proof: f.signed(challenge) }),
  ).toEqual({ state: "unavailable" });
  expect(delivery).not.toHaveBeenCalled();
  expect(f.owner.history()).toEqual([]);
});
