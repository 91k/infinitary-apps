import { generateKeyPairSync, randomUUID } from "node:crypto";
import type { SecretCustody } from "./custody";

/**
 * A Mac's own approval key as its custody keeps it (`SECRET_APPROVER_NAMES`,
 * docs/secrets.md, "Remote decisions"): the private half never leaves this
 * computer; only `device` and `publicKey` are ever sent.
 */
export type ApproverKey = { device: string; privateKey: string; publicKey: string };

/** The key this computer keeps: null when it keeps none, undefined when its custody cannot be read now. */
export async function readApproverKey(
  custody: SecretCustody,
): Promise<ApproverKey | null | undefined> {
  const read = await custody.read("root");
  if (read.kind === "absent") return null;
  if (read.kind !== "value") return undefined;
  try {
    return JSON.parse(read.bytes.toString("utf8")) as ApproverKey;
  } finally {
    read.bytes.fill(0);
  }
}

/** A new P-256 key under a new device id, kept in this computer's custody; undefined when it could not be kept. */
export async function makeApproverKey(custody: SecretCustody): Promise<ApproverKey | undefined> {
  const pair = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const made: ApproverKey = {
    device: randomUUID(),
    privateKey: pair.privateKey.export({ format: "der", type: "pkcs8" }).toString("base64"),
    publicKey: pair.publicKey.export({ format: "der", type: "spki" }).toString("base64"),
  };
  const bytes = Buffer.from(JSON.stringify(made));
  try {
    return (await custody.write("root", bytes)) === "stored" ? made : undefined;
  } finally {
    bytes.fill(0);
  }
}
