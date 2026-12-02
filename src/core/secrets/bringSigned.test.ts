import { generateKeyPairSync, sign } from "node:crypto";
import { chmodSync, existsSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Card } from "@shared/cards";
import { SECRET_BRING_CARD_WORDS, secretBringRows } from "@shared/secretBring";
import { SECRET_DEVICE_WORDS } from "@shared/secrets";
import { describe, expect, it } from "vitest";
import { disposableCustody } from "../../../tests/helpers/disposableCustody";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { asAView } from "../askedFromAView";
import { hostEnv } from "../hostEnv";
import { decisionMessage } from "./approvals";
import { type SecretBringEnded, type SecretBringRequest, SecretBrings } from "./bring";
import { SECRET_BRING_WORDS } from "./commandWords";
import { ProtectedSecrets } from "./protected";
import { SecretsSettings } from "./settings";

// Intent: INF-7282's approved plan, part 2 (option B, the captain's choice:
// "Also on the phone, with Face ID, as its Allow once works"). A bring that
// hands a kept key to its program is approved where it is pressed: a phone
// or Mac enrolled to approve signs its Bring as it signs an Allow once, and
// the first mate's computer accepts that in place of its own Touch ID. The
// plan's option text: "Today a Bring pressed on another Mac raises Touch ID
// on Kun's MacBook Pro, where nobody is", so an unsigned press from a paired
// view runs nothing. The home's Secrets and brings are the real owners,
// joined as src/core/secrets/wiring.ts joins them; custody and the home's
// confirmation are stand-ins and the approving device is a real P-256 key.
//
// Integration (docs/test-cohorts.md): a case runs one real /bin/sh program
// through the recipient's private copies; a case took under 0.5 s on an
// Apple silicon Mac.
const BUDGET = { timeout: 15_000 };
const UNLOCK = "vault_invented_unlock_7286";
const LOGIN = "vault_invented_login_7286";
const DEVICE = "6C2F1B0E-3D7A-4A55-9E21-7B8C4D2E1F09";
type Raised = Omit<Card, "author" | "priority" | "status" | "createdAt">;

function home() {
  const cards: Raised[] = [];
  const heard: SecretBringEnded[] = [];
  let confirms = 0;
  const settings: SecretsSettings = new SecretsSettings({
    open: (initialize) =>
      ProtectedSecrets.open({
        dir: scratchDir("secret-bring-signed-"),
        custody: disposableCustody(),
        initialize,
        environment: () => hostEnv(),
        authentication: {
          available: async () => true,
          confirm: async () => {
            confirms += 1;
            return true;
          },
        },
      }),
    raise: (card) => {
      cards.push(card);
    },
    withdraw: () => {},
    changed: () => {},
    keyBrings: (nonce) => brings.keyBrings(nonce),
  });
  const brings: SecretBrings = new SecretBrings({
    owner: async (initialize) => (await settings.ready(initialize))?.protected,
    offered: true,
    environment: () => hostEnv(),
    raise: (card) => {
      cards.push(card);
    },
    withdraw: () => {},
    changed: () => {},
    brought: (_task, ended) => {
      heard.push(ended);
    },
  });
  const pair = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  /** The unlock key, as the captain kept it in Settings → Secrets; it also sets Secrets up. */
  let unlockKept: Promise<unknown> | undefined;
  const keepUnlock = () => {
    unlockKept ??= settings.put({
      ref: "unlock",
      label: "Vault unlock",
      value: UNLOCK,
      expectedVersion: 0,
      expectedRevision: null,
      environment: "",
    });
    return unlockKept;
  };
  /** The captain turns on a phone's approvals and confirms its code on the home. */
  const enroll = async () => {
    await keepUnlock();
    const key = pair.publicKey.export({ format: "der", type: "spki" }).toString("base64");
    await settings.enroll({ device: DEVICE, label: "iPhone", key });
    const effect = cards
      .at(-1)
      ?.actions.find((action) => action.label === SECRET_DEVICE_WORDS.confirm)?.effect;
    if (effect?.kind !== "host" || !effect.arg) throw new Error("No enrollment card.");
    await settings.decide(effect.arg);
  };
  /** A bring whose program needs the kept unlock key, as `av export --json` would. */
  const keyBring = async () => {
    await keepUnlock();
    const folder = realpathSync(scratchDir("secret-bring-signed-project-"));
    const program = join(folder, "export-json");
    writeFileSync(
      program,
      `#!/bin/sh\ntouch ran\n[ "$VAULT_SESSION" = '${UNLOCK}' ] || exit 4\nprintf '{"login":"${LOGIN}"}'\n`,
    );
    chmodSync(program, 0o755);
    const input: SecretBringRequest = {
      id: "key-bring",
      reason: "Move the staging login out of the vault",
      from: {
        tool: "Test vault",
        source: { run: [program], folder },
        reads: "json",
        secrets: [{ name: "login" }],
        uses: { VAULT_SESSION: "unlock" },
      },
    };
    expect(await brings.commandFor("task-a").bring(input)).toEqual({
      bring: input.id,
      state: "waiting",
    });
    const card = cards.at(-1);
    const offer = card && secretBringRows({ ...card, author: "host" });
    if (!offer) throw new Error("The card offers no rows.");
    return { pass: offer.pass, ran: () => existsSync(join(folder, "ran")) };
  };
  /** The phone's Allow over the bring's challenge, as it signs one for a use. */
  const signed = async (tamper = false) => {
    const approvals = await settings.approvals(DEVICE);
    const waiting = approvals.brings?.[0];
    if (!waiting?.nonce || !approvals.home)
      throw new Error("No challenge for the enrolled device.");
    const signature = sign(
      "sha256",
      Buffer.from(
        decisionMessage({
          home: approvals.home,
          device: DEVICE,
          generation: 1,
          request: waiting.request,
          digest: tamper ? "0".repeat(64) : waiting.digest,
          nonce: waiting.nonce,
          expires: waiting.expires,
        }),
      ),
      { key: pair.privateKey, dsaEncoding: "der" },
    ).toString("base64");
    return { device: DEVICE, generation: 1, nonce: waiting.nonce, signature };
  };
  const kept = async () => (await settings.view()).entries.map((entry) => entry.label).sort();
  return { settings, brings, heard, enroll, keyBring, signed, kept, confirms: () => confirms };
}

describe("a bring that hands a kept key to its program, approved where it is pressed", () => {
  it(
    "takes an enrolled phone's signed Bring in place of this computer's confirmation",
    BUDGET,
    async () => {
      const h = home();
      await h.enroll();
      const { pass, ran } = await h.keyBring();
      // Only the enrolled device gets the challenge it signs; another device reads the bring without one.
      expect((await h.settings.approvals("someone-else")).brings).toMatchObject([
        { pass, nonce: null, secrets: ["Vault unlock"] },
      ]);
      const before = h.confirms();
      const decision = await h.signed();
      expect(
        await asAView(() => h.brings.bringInto({ pass, picked: ["s1"], decision }), {
          view: "paired-phone",
        }),
      ).toEqual({ brought: true });
      expect(h.confirms()).toBe(before);
      expect(ran()).toBe(true);
      expect(h.heard).toMatchObject([{ state: "kept", secrets: [{ name: "login" }] }]);
      expect(await h.kept()).toEqual(["Vault unlock", "login"]);
      // The key's run is recorded as this phone's approval, beside the bring's own read.
      expect(
        (await h.settings.view()).history.filter((one) => one.secrets.includes("unlock")),
      ).toMatchObject([{ approval: "remote", device: DEVICE, state: "completed" }]);
      expect((await h.settings.approvals(DEVICE)).brings).toEqual([]);
    },
  );

  it(
    "refuses a paired view's Bring with no signed approval, runs nothing and asks nothing here",
    BUDGET,
    async () => {
      const h = home();
      const { pass, ran } = await h.keyBring();
      const before = h.confirms();
      expect(
        await asAView(() => h.brings.bringInto({ pass, picked: ["s1"] }), { view: "older-mac" }),
      ).toEqual({ brought: false, words: SECRET_BRING_CARD_WORDS.approveHere() });
      expect(h.confirms()).toBe(before);
      expect(ran()).toBe(false);
      expect(h.heard).toEqual([]);
      // The card and its pass still wait, so the first mate's computer can still bring it with its own confirmation.
      expect(await h.brings.bringInto({ pass, picked: ["s1"] })).toEqual({ brought: true });
      expect(h.confirms()).toBe(before + 1);
      expect(ran()).toBe(true);
      expect(await h.kept()).toEqual(["Vault unlock", "login"]);
    },
  );

  it("runs nothing on a signed Bring whose signature does not pass", BUDGET, async () => {
    const h = home();
    await h.enroll();
    const { pass, ran } = await h.keyBring();
    const before = h.confirms();
    const decision = await h.signed(true);
    expect(
      await asAView(() => h.brings.bringInto({ pass, picked: ["s1"], decision }), {
        view: "paired-phone",
      }),
    ).toEqual({ brought: true });
    expect(h.heard).toEqual([
      { bring: "key-bring", state: "failed", why: SECRET_BRING_WORDS.unlockNotApproved },
    ]);
    expect(h.confirms()).toBe(before);
    expect(ran()).toBe(false);
    expect(await h.kept()).toEqual(["Vault unlock"]);
  });
});
