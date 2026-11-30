import { generateKeyPairSync, sign } from "node:crypto";
import { realpath, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Card } from "@shared/cards";
import { SECRET_DEVICE_WORDS, SECRETS_WORDS } from "@shared/secrets";
import { describe, expect, it } from "vitest";
import { disposableCustody } from "../../../tests/helpers/disposableCustody";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { decisionMessage } from "./approvals";
import { ProtectedSecrets } from "./protected";
import { SecretsSettings } from "./settings";

// Intent: INF-7687's reproduction of issue #150, Secrets approvals that never
// complete on a Linux AppImage install. Without its polkit action the system
// answers available() false and confirm() false (checked on Ubuntu 22.04 with
// polkit 0.105), so every Allow the use card offered came back with "No
// confirmation was accepted" and ran nothing. A card offers no Allow its
// computer cannot carry out, says why, and nothing asks the system to confirm.
// Custody and the system confirmation are disposable stand-ins; the program is
// a real /bin/sh script and the phone's key and signature are real P-256 ones.

type Raised = Omit<Card, "author" | "priority" | "status" | "createdAt">;
const PHONE = "3B9E1D52-7A4C-4F18-8D6E-2C5A9F0B7E41";

function fixture() {
  const dir = scratchDir("secrets-cannot-confirm-");
  const custody = disposableCustody();
  const cards: Raised[] = [];
  let canConfirm = true;
  let confirms = 0;
  const settings = new SecretsSettings({
    open: (initialize) =>
      ProtectedSecrets.open({
        dir,
        custody,
        initialize,
        environment: () => ({}),
        authentication: {
          available: async () => canConfirm,
          confirm: async () => {
            confirms += 1;
            return canConfirm;
          },
        },
      }),
    raise: (card) => {
      cards.push(card);
    },
    withdraw: () => {},
    changed: () => {},
  });
  const click = async (label: string, card = cards.at(-1)) => {
    const effect = card?.actions.find((action) => action.label === label)?.effect;
    if (effect?.kind !== "host" || effect.op !== "secrets-decision" || !effect.arg)
      throw new Error(`No trusted action labelled ${label}.`);
    await settings.decide(effect.arg);
  };
  const deploy = async () => {
    await settings.put({
      ref: "website-staging",
      label: "Website deployment",
      value: "invented-staging-deploy-token",
      expectedVersion: 0,
      expectedRevision: null,
      environment: "Staging",
    });
    const cwd = await realpath(scratchDir("secrets-cannot-confirm-run-"));
    const script = join(cwd, "deploy.sh");
    await writeFile(script, 'test -n "$DEPLOY_TOKEN"\n');
    const asked = await settings.commandFor({ task: "deploy-task" }).inject({
      id: "deploy-1",
      reason: "Deploy the website to staging",
      cwd,
      argv: ["/bin/sh", script],
      env: { DEPLOY_TOKEN: "website-staging" },
    });
    const card = () => cards.findLast((one) => one.id === `card-secrets-use-${asked.request}`);
    const labels = () => card()?.actions.map((action) => action.label);
    const state = async () =>
      (await settings.view()).uses.find((one) => one.request === asked.request)?.state;
    return { asked, card, labels, state };
  };
  return {
    settings,
    click,
    deploy,
    confirms: () => confirms,
    cannotConfirm: () => {
      canConfirm = false;
    },
  };
}

describe("a use card on a computer that cannot confirm the person", () => {
  it("offers only Not now, says why, and never asks the system", async () => {
    const f = fixture();
    f.cannotConfirm();
    const use = await f.deploy();
    expect(use.asked.state).toBe("waiting");
    expect(use.labels()).toEqual([SECRETS_WORDS.deny]);
    expect(use.card()?.body).toContain(
      "This computer cannot confirm it is you, so it offers no Allow",
    );
    await f.click(SECRETS_WORDS.deny, use.card());
    expect(await use.state()).toBe("denied");
    expect(f.confirms()).toBe(0);
  });

  it("keeps Only this time for an enrolled phone, and a press here asks nothing and says where to allow", async () => {
    const f = fixture();
    const pair = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
    const key = pair.publicKey.export({ format: "der", type: "spki" }).toString("base64");
    await f.settings.put({
      ref: "calendar",
      label: "Planning calendar",
      value: "invented-calendar-token",
      expectedVersion: 0,
      expectedRevision: null,
      environment: "Personal",
    });
    await f.settings.enroll({ device: PHONE, label: "Kun’s iPhone", key });
    await f.click(SECRET_DEVICE_WORDS.confirm);
    expect((await f.settings.view()).devices).toHaveLength(1);
    const enrolling = f.confirms();
    f.cannotConfirm();
    const use = await f.deploy();
    expect(use.labels()).toEqual([SECRETS_WORDS.once, SECRETS_WORDS.deny]);

    await f.click(SECRETS_WORDS.once, use.card());
    expect(f.confirms()).toBe(enrolling);
    expect(await use.state()).toBe("waiting");
    expect((await f.settings.view()).message).toBe(
      "This computer cannot confirm it is you, so allow this once from a phone or Mac that approves secret uses.",
    );
    expect(use.labels()).toEqual([SECRETS_WORDS.once, SECRETS_WORDS.deny]);

    // The phone carries out the Only this time this card kept.
    const approvals = await f.settings.approvals(PHONE);
    const waiting = approvals.waiting.find((one) => one.request === use.asked.request);
    if (!waiting?.nonce || !approvals.home) throw new Error("No challenge for the enrolled phone.");
    const fields = {
      home: approvals.home,
      device: PHONE,
      generation: 1,
      request: waiting.request,
      digest: waiting.digest,
      nonce: waiting.nonce,
      expires: waiting.expires,
    };
    const decided = await f.settings.decideRemotely({
      kind: "allow",
      request: waiting.request,
      device: PHONE,
      generation: 1,
      nonce: waiting.nonce,
      signature: sign("sha256", Buffer.from(decisionMessage(fields)), {
        key: pair.privateKey,
        dsaEncoding: "der",
      }).toString("base64"),
    });
    expect(["launched", "executing", "completed"]).toContain(decided.state);
  });
});
