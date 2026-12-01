import type {
  CustodyRead,
  CustodyRemove,
  CustodySetup,
  CustodySlot,
  CustodyWrite,
  SecretCustody,
} from "../../src/core/secrets/custody";

/**
 * A disposable stand-in for platform custody (docs/secrets.md, "Native
 * custody"): slots held in this process's memory, with switches for the
 * states a real Keychain or Secret Service reports. A fixture only - the
 * native adapters' own probes prove the platform stores.
 */
export type DisposableCustody = SecretCustody & {
  state: "open" | "locked" | "unavailable";
  /**
   * What a Linux store lacks, as its silent reading answers it: with no
   * keyring the store reads empty and refuses a first write; with no store
   * it refuses both.
   */
  lacks: CustodySetup | undefined;
  slots: Map<CustodySlot, Buffer>;
  writes: CustodySlot[];
};

export function disposableCustody(): DisposableCustody {
  const custody: DisposableCustody = {
    state: "open",
    lacks: undefined,
    slots: new Map(),
    writes: [],
    async read(slot): Promise<CustodyRead> {
      if (custody.lacks === "no-store") return { kind: "unavailable" };
      if (custody.state !== "open") return { kind: custody.state };
      const bytes = custody.slots.get(slot);
      return bytes ? { kind: "value", bytes: Buffer.from(bytes) } : { kind: "absent" };
    },
    async write(slot, bytes): Promise<CustodyWrite> {
      if (custody.lacks) return "unavailable";
      if (custody.state !== "open") return custody.state;
      custody.slots.set(slot, Buffer.from(bytes));
      custody.writes.push(slot);
      return "stored";
    },
    async setup() {
      return custody.lacks;
    },
    async remove(slot): Promise<CustodyRemove> {
      if (custody.state !== "open") return custody.state;
      return custody.slots.delete(slot) ? "removed" : "absent";
    },
  };
  return custody;
}
