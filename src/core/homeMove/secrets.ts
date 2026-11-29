import { createHash } from "node:crypto";
import type { RecoveryFiles } from "../secrets/recoveryArchive";
import type { SecretsSettings } from "../secrets/settings";
import {
  readSealedSecrets,
  readStandbyLocks,
  type SealedSecrets,
  sealKeyTo,
  writeSealedHere,
  writeSealedSecrets,
} from "../standby/sealedSecrets";
import type { OutgoingHost } from "./outgoing";
import { HOME_MOVE_WORDS } from "./words";

/** The protected owner's side of a move's Secrets (`ProtectedSecrets.sealForMove`). */
export type MoveSealer = {
  sealForMove: <T>(
    move: string,
    seal: (files: RecoveryFiles, home: string, lock: { device: string; key: string }) => T,
  ) => Promise<T | "unavailable">;
};

/**
 * What a move's sealed file says it was made of: never what the copies'
 * sealing makes (`StandbySecrets`), so a first mate started here again seals
 * the values afresh, without the move's lock, at its first chance.
 */
function moveMade(move: string): string {
  return createHash("sha256").update(`home-move:${move}`).digest("hex");
}

/**
 * Seals the Secrets for a move (docs/devices.md, "Secrets in a move"), after
 * the stop and before the record's last pass: the protected owner spends the
 * captain's pass and hands the archive's fresh key, which is sealed to the
 * one lock the captain confirmed and again to each copy's lock, in the file
 * the copies' Secrets already live in. Answers whether it was written.
 */
export async function sealSecretsForMove(
  userData: string,
  owner: MoveSealer,
  move: string,
  now: number,
): Promise<boolean> {
  const locks = readStandbyLocks(userData).locks;
  const sealed = await owner.sealForMove(
    move,
    (files, home, lock): SealedSecrets => ({
      format: 1,
      source: home,
      made: moveMade(move),
      at: now,
      archive: files.archive.toString("base64"),
      keys: [
        ...locks
          .filter((each) => each.device !== lock.device)
          .slice(0, 63)
          .map((each) => sealKeyTo(each, files.archive, files.key)),
        sealKeyTo(lock, files.archive, files.key),
      ],
    }),
  );
  if (sealed === "unavailable") return false;
  writeSealedSecrets(userData, sealed);
  writeSealedHere(userData, sealed);
  return true;
}

/**
 * A move that did not happen: the destination's key leaves the file a move
 * sealed, so the record here never again opens to that lock. The copies'
 * keys stay until the first mate here seals the values afresh.
 */
export function dropSecretsMoveKey(userData: string, move: string, deviceId: string): void {
  const sealed = readSealedSecrets(userData);
  if (!sealed || sealed.made !== moveMade(move)) return;
  const keys = sealed.keys.filter((each) => each.device !== deviceId);
  writeSealedSecrets(userData, keys.length ? { ...sealed, keys } : null);
}

/**
 * The old home's side of a move's Secrets, on this run's own Secrets
 * (`OutgoingHost.moveSecrets`): `speaks` says whether the destination's
 * version takes them.
 */
export function moveSecretsHost(
  userData: string,
  secrets: Pick<SecretsSettings, "shown" | "sealedState" | "moveOwner">,
  speaks: (deviceId: string) => boolean,
): NonNullable<OutgoingHost["moveSecrets"]> {
  return {
    speaks,
    ready: async () => {
      if (!secrets.shown() || (await secrets.sealedState()) === undefined) return "closed";
      return (await (await secrets.moveOwner())?.canConfirm()) ? "ready" : "no-confirm";
    },
    confirm: async (move, lock, name) =>
      (await secrets.moveOwner())?.confirmMove(move, lock, HOME_MOVE_WORDS.secretsReason(name)) ??
      "unavailable",
    seal: async (move) => {
      const owner = await secrets.moveOwner();
      return owner ? sealSecretsForMove(userData, owner, move, Date.now()) : false;
    },
    drop: (move, deviceId) => {
      void secrets
        .moveOwner()
        .then((owner) => owner?.endMove(move))
        .catch(() => {});
      dropSecretsMoveKey(userData, move, deviceId);
    },
  };
}
