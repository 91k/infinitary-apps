import { EventEmitter } from "node:events";
import { PACKAGE_ORDER_PASSWORD_MAX, WORK_PACKAGE_ORDER } from "@shared/workUpdate";
import { describe, expect, it } from "vitest";
import { WebSocket } from "ws";
import { FramePartsReader } from "./frameParts";
import { Outbox } from "./outbox";

/**
 * A socket that records what the outbox writes and pings, and answers only
 * when the test says, as a device on a slow link does.
 */
class Recorded extends EventEmitter {
  readyState: number = WebSocket.OPEN;
  readonly pieces: { data: Buffer; fin: boolean; done?: (error?: Error) => void }[] = [];
  readonly pings: string[] = [];

  send(data: Buffer, options: { binary: boolean; fin: boolean }, done?: (error?: Error) => void) {
    expect(options.binary).toBe(false);
    this.pieces.push({ data: Buffer.from(data), fin: options.fin, ...(done ? { done } : {}) });
  }

  ping(data: string) {
    this.pings.push(data);
  }

  answer(name: string) {
    this.emit("pong", Buffer.from(name));
  }

  /** Answers every ping it has seen until nothing more is written. */
  answerAll(): void {
    let answered = 0;
    while (answered < this.pings.length) this.answer(this.pings[answered++] as string);
  }

  bytes(): number {
    return this.pieces.reduce((total, piece) => total + piece.data.length, 0);
  }

  close() {
    this.readyState = WebSocket.CLOSED;
    this.emit("close");
  }
}

function outbox(options: { pieceBytes: number; aheadMs: number; aheadBytes?: number }) {
  let now = 1_000;
  const socket = new Recorded();
  const out = new Outbox(socket as unknown as WebSocket, {
    aheadBytes: Number.POSITIVE_INFINITY,
    ...options,
    now: () => now,
  });
  return {
    socket,
    out,
    advance: (ms: number) => {
      now += ms;
    },
  };
}

describe("the outbox that paces what the home writes to a device", () => {
  it("writes a long frame in pieces of whole characters, the last finishing it and hearing it went", () => {
    const { socket, out } = outbox({ pieceBytes: 8, aheadMs: 1_000 });
    const text = "harbour € tide 😀 pilot é ".repeat(20);
    let heard = 0;
    out.send(text, () => heard++);
    socket.answerAll();

    expect(out.waiting).toBe(0);
    expect(Buffer.concat(socket.pieces.map((piece) => piece.data)).toString("utf8")).toBe(text);
    expect(socket.pieces.length).toBeGreaterThan(text.length / 64);
    expect(socket.pieces.map((piece) => piece.fin).filter(Boolean)).toHaveLength(1);
    expect(socket.pieces.at(-1)?.fin).toBe(true);
    const decoder = new TextDecoder("utf-8", { fatal: true });
    for (const piece of socket.pieces) expect(() => decoder.decode(piece.data)).not.toThrow();
    expect(socket.pieces.filter((piece) => piece.done)).toHaveLength(1);
    socket.pieces.at(-1)?.done?.();
    expect(heard).toBe(1);
  });

  it("sends a device that reads parts each piece of a long frame as a whole message after its length", () => {
    const { socket, out } = outbox({ pieceBytes: 8, aheadMs: 1_000 });
    out.parts = true;
    const text = "harbour € tide 😀 pilot é ".repeat(20);
    let heard = 0;
    out.send(text, () => heard++);
    out.send("short");
    socket.answerAll();

    const [header, ...rest] = socket.pieces;
    expect(JSON.parse(header?.data.toString("utf8") ?? "")).toEqual({
      t: "parts",
      bytes: Buffer.byteLength(text),
    });
    expect(socket.pieces.every((piece) => piece.fin)).toBe(true);
    const decoder = new TextDecoder("utf-8", { fatal: true });
    for (const piece of rest) expect(() => decoder.decode(piece.data)).not.toThrow();
    // A frame no longer than one piece still goes whole, with no header.
    expect(rest.at(-1)?.data.toString("utf8")).toBe("short");
    expect(socket.pieces.filter((piece) => piece.done)).toHaveLength(1);
    for (const piece of socket.pieces) piece.done?.();
    expect(heard).toBe(1);

    const reader = new FramePartsReader();
    const read = socket.pieces.map((piece) => reader.read(piece.data));
    expect(read.filter((frame) => frame !== undefined)).toEqual([text, "short"]);
    expect(reader.joined).toBe(1);
  });

  it("sends only one piece ahead of a device that has not answered, and the next once it does", () => {
    const { socket, out, advance } = outbox({ pieceBytes: 4, aheadMs: 1_000 });
    out.send("a".repeat(40));
    expect(socket.bytes()).toBe(4);
    expect(socket.pings).toEqual(["1"]);
    expect(out.waiting).toBe(36);
    expect(out.unanswered).toBe(4);

    // A slow device: four bytes a second is four bytes in a second's lead.
    advance(1_000);
    socket.answer("1");
    expect(socket.bytes()).toBe(8);
    expect(socket.pings).toEqual(["1", "2"]);
    expect(out.unanswered).toBe(4);
  });

  it("lets more go ahead as the answers measure a faster link, growing by at most what was answered", () => {
    const { socket, out, advance } = outbox({ pieceBytes: 4, aheadMs: 1_000 });
    out.send("a".repeat(4_000));
    const leads: number[] = [];
    for (let round = 0; round < 5; round++) {
      advance(1);
      socket.answer(socket.pings.at(-1) as string);
      leads.push(out.unanswered);
    }
    expect(leads).toEqual([8, 16, 32, 64, 128]);

    // Then the link slows to four bytes a second: the lead falls back to one piece.
    advance(32_000);
    socket.answer(socket.pings.at(-1) as string);
    expect(out.unanswered).toBe(4);
  });

  // INF-5155 review: two seconds of a link faster than about 16 MiB/s passed
  // the home's 32 MiB limit by itself, so a fast computer was cut as behind.
  it("lets no more than its most go ahead, however fast the answers measure the link", () => {
    const { socket, out, advance } = outbox({ pieceBytes: 4, aheadMs: 1_000, aheadBytes: 48 });
    out.send("a".repeat(4_000));
    const leads: number[] = [];
    for (let round = 0; round < 6; round++) {
      advance(1);
      socket.answer(socket.pings.at(-1) as string);
      leads.push(out.unanswered);
    }
    expect(leads).toEqual([8, 16, 32, 48, 48, 48]);
  });

  it("takes a pong for its ping and every one before it, and one naming no ping for the oldest", () => {
    const { socket, out, advance } = outbox({ pieceBytes: 4, aheadMs: 1_000 });
    out.send("a".repeat(400));
    advance(1);
    socket.answer("1");
    expect(socket.pings).toEqual(["1", "2", "3"]);
    expect(out.unanswered).toBe(8);

    // The device answers only the newest ping it read: both are answered for.
    advance(1);
    socket.answer("3");
    expect(out.unanswered).toBe(16);
    const before = socket.bytes();

    // A pong naming no ping, as a device answering an empty ping would send, answers the oldest.
    advance(1);
    socket.answer("");
    expect(socket.bytes()).toBeGreaterThan(before);
  });

  it("names everything written in the heartbeat's ping, so its pong answers for it", () => {
    const { socket, out, advance } = outbox({ pieceBytes: 1_000, aheadMs: 1_000 });
    out.send("small");
    expect(socket.pings).toEqual([]);
    out.mark();
    expect(socket.pings).toEqual(["1"]);
    advance(10);
    socket.answer("1");
    expect(out.unanswered).toBe(0);
  });

  // INF-7084: a removed phone hears `unpaired` after the frame being written, never behind a queue meant for it.
  it("sends its last frame after the frame being written, in place of those not yet begun, and nothing after", async () => {
    const { socket, out } = outbox({ pieceBytes: 4, aheadMs: 1_000 });
    out.parts = true;
    const heard: string[] = [];
    const hear = (name: string) => (error?: Error) =>
      heard.push(`${name}: ${error?.message ?? "sent"}`);
    out.send("harbour pilot", hear("being written"));
    out.send("tide table", hear("waiting"));
    // Only the first frame's length has gone ahead of an answer, so the rest of it waits behind it.
    expect(socket.pieces).toHaveLength(1);

    out.last('{"t":"unpaired"}');
    out.send("after", hear("after"));
    socket.answerAll();
    for (const piece of socket.pieces) piece.done?.();
    await Promise.resolve();

    const reader = new FramePartsReader();
    const read = socket.pieces.map((piece) => reader.read(piece.data));
    expect(read.filter((frame) => frame !== undefined)).toEqual([
      "harbour pilot",
      '{"t":"unpaired"}',
    ]);
    expect(heard).toEqual([
      "waiting: The connection is closing.",
      "being written: sent",
      "after: The connection is closing.",
    ]);
    expect(out.waiting).toBe(0);
  });

  it("fails what was still waiting when the connection closes, and what is sent after", async () => {
    const { socket, out } = outbox({ pieceBytes: 4, aheadMs: 1_000 });
    const failed: string[] = [];
    out.send("a".repeat(40), (error) => failed.push(error?.message ?? "sent"));
    socket.close();
    expect(failed).toEqual(["The connection closed before this was sent."]);
    expect(out.waiting).toBe(0);

    out.send("late", (error) => failed.push(error?.message ?? "sent"));
    await Promise.resolve();
    expect(failed).toEqual([
      "The connection closed before this was sent.",
      "The connection is closed.",
    ]);
    expect(socket.bytes()).toBe(4);
  });

  // The package install order (docs/devices.md, "Updating a package over the
  // connection"): the account's password is held only for that order, so the
  // bytes the outbox was handed are zeroed once written, or once dropped.
  // The review of the package install order: the account's password never
  // waits in the outbox, even while the window is full, and its bytes are
  // zeroed once the socket wrote them or the connection dropped first.
  it("writes a credential order whole and at once while the window is full, and zeroes its bytes", () => {
    const { socket, out } = outbox({ pieceBytes: 64, aheadMs: 1_000 });
    out.send("x".repeat(64));
    out.send("y".repeat(64));
    expect(out.waiting).toBe(64);
    const order = '{"password":"correct horse"}';
    const written = Buffer.from(order, "utf8");
    // Not through `whenClear`: something still waits, so the order is refused, never queued.
    expect(out.sendSecretOrder(written)).toBe(false);
    expect(written.every((byte) => byte === 0)).toBe(true);
    expect(out.waiting).toBe(64);

    socket.answerAll();
    expect(out.waiting).toBe(0);
    // The device answers nothing more, so the window is full again.
    out.send("z".repeat(64));
    const before = socket.pieces.length;
    const credential = Buffer.from(order, "utf8");
    let heard: Error | undefined | null = null;
    expect(out.sendSecretOrder(credential, (error) => (heard = error))).toBe(true);
    expect(out.waiting).toBe(0);
    expect(socket.pieces.slice(before).map((piece) => piece.data.toString("utf8"))).toEqual([
      order,
    ]);
    expect(socket.pieces.at(-1)?.fin).toBe(true);
    expect(credential.every((byte) => byte !== 0)).toBe(true);
    socket.pieces.at(-1)?.done?.();
    expect(heard).toBeUndefined();
    expect(credential.every((byte) => byte === 0)).toBe(true);

    // The longest password the order takes, every character one JSON writes
    // as six bytes, is far past a 4 KiB piece and still goes whole and at once.
    const paced = outbox({ pieceBytes: 4 * 1024, aheadMs: 1_000 });
    const longest = JSON.stringify({
      t: "invoke",
      id: Number.MAX_SAFE_INTEGER,
      channel: WORK_PACKAGE_ORDER,
      args: [
        {
          password: "\u0001".repeat(PACKAGE_ORDER_PASSWORD_MAX),
          size: Number.MAX_SAFE_INTEGER,
          sha256: "f".repeat(64),
        },
      ],
    });
    expect(longest.length).toBeGreaterThan(6 * PACKAGE_ORDER_PASSWORD_MAX);
    expect(paced.out.sendSecretOrder(Buffer.from(longest, "utf8"))).toBe(true);
    expect(paced.out.waiting).toBe(0);
    expect(paced.socket.pieces.map((piece) => piece.data.toString("utf8"))).toEqual([longest]);

    // A connection that closed before it: nothing is written, and the bytes are zeroed.
    const closed = outbox({ pieceBytes: 64, aheadMs: 1_000 });
    closed.socket.close();
    const dropped = Buffer.from('{"password":"battery staple"}', "utf8");
    expect(closed.out.sendSecretOrder(dropped)).toBe(true);
    expect(closed.socket.pieces).toHaveLength(0);
    expect(dropped.every((byte) => byte === 0)).toBe(true);
  });
});
