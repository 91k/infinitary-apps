import { WebSocket } from "ws";
import { partsHeader } from "./frameParts";

/**
 * What the home writes to one device, paced by the device's own answers
 * (docs/connection.md, "Pacing and liveness"; INF-2669). Every frame is
 * written in pieces, each followed by a ping that names it, and the device's
 * pong for that ping says the piece arrived. Only so much goes ahead of the
 * newest answer - a window that follows the rate the device's answers
 * measure - and the rest waits here. So on a slow link the home hears an
 * answer every piece instead of only once the whole catch-up has arrived,
 * and a ping or pong either side sends waits behind about one window rather
 * than behind everything the home had to say. To a device that reads parts
 * (`readsFrameParts`), each piece of a longer frame goes as a whole message
 * after a header naming the frame's length, so it hears every piece too.
 */
export type OutboxOptions = {
  /** The smallest piece, and the least that may go ahead of an answer. */
  pieceBytes: number;
  /** On a faster link, how much of its measured rate may go ahead of an answer. */
  aheadMs: number;
  /**
   * The most that may go ahead of an answer, however fast the link: what
   * waits in the socket stays under the home's `maxBufferedBytes` with an
   * order still to come beside it, so a fast link is never cut as behind.
   */
  aheadBytes: number;
  now?: () => number;
};

/**
 * The longest credential order written whole (`sendSecretOrder`), whatever
 * the pacing's piece is then: a password of `PACKAGE_ORDER_PASSWORD_MAX`
 * characters, each of which JSON may write as six bytes (`\u0001`), and the
 * order around it fit with room to spare.
 */
export const SECRET_ORDER_MAX_BYTES = 16 * 1024;

/** `first` marks the piece a frame begins with: the frames behind one being written start there. */
type Piece = {
  data: Buffer;
  fin: boolean;
  first?: true;
  /** Of a frame sent as an order (`sendOrder`), counted in `waitingOrder`. */
  order?: true;
  done?: (error?: Error) => void;
};
/** A ping the device has not answered: the bytes written before it, and since when they were going. */
type Mark = { n: number; end: number; from: number };

export class Outbox {
  private readonly queue: Piece[] = [];
  /** What waits to join the queue until everything ahead of it has been written (`whenClear`). */
  private readonly held: (() => void)[] = [];
  /** Who waits for the device to answer for every byte up to `end` (`whenAnswered`). */
  private awaited: { end: number; go: (answered: boolean) => void }[] = [];
  private releasing = false;
  /** `last` sent its frame: nothing is written after it. */
  private ended = false;
  private queuedBytes = 0;
  private orderBytes = 0;
  private written = 0;
  private answered = 0;
  private marked = 0;
  private marks: Mark[] = [];
  private lastMark = 0;
  private window: number;
  private lastAnswerAt: number;
  /** When the first byte after the newest mark was written. */
  private writingFrom: number | undefined;
  private readonly now: () => number;
  /** Whether the device reads a frame longer than one piece as parts (`readsFrameParts`), from its hello. */
  parts = false;

  constructor(
    private readonly ws: WebSocket,
    private readonly options: OutboxOptions,
  ) {
    this.now = options.now ?? Date.now;
    this.window = options.pieceBytes;
    this.lastAnswerAt = this.now();
    ws.on("pong", (data: Buffer) => this.answer(data));
    ws.once("close", () => this.drop());
  }

  get waiting(): number {
    return this.queuedBytes;
  }

  /** Of `waiting`, the bytes of frames sent as orders. */
  get waitingOrder(): number {
    return this.orderBytes;
  }

  get unanswered(): number {
    return this.written - this.answered;
  }

  /**
   * Sends one text frame, in pieces if it is longer than one: the pieces of
   * one message, or, to a device that reads parts, a header and then each
   * piece as a whole message. `done` hears the last piece written, or why it
   * never will be.
   */
  send(text: string, done?: (error?: Error) => void): void {
    this.write(text, false, done);
  }

  /** Sends an order that joined through `whenClear`, its bytes counted in `waitingOrder` too. */
  sendOrder(text: string, done?: (error?: Error) => void): void {
    this.write(text, true, done);
  }

  /**
   * Sends an order that carries a credential from `data`, which the outbox
   * owns from here: the frame goes to the socket whole and at once, never
   * into the queue, so the credential never waits here behind the window or
   * a slow device. Only a frame that joined through `whenClear` and is at
   * most `SECRET_ORDER_MAX_BYTES` can: any other is refused with false, and
   * `done` is not called.
   * `data` is zeroed once the socket wrote it, or at once when it was not sent.
   */
  sendSecretOrder(data: Buffer, done?: (error?: Error) => void): boolean {
    if (this.queue.length || data.length > SECRET_ORDER_MAX_BYTES) {
      data.fill(0);
      return false;
    }
    if (this.ws.readyState !== WebSocket.OPEN || this.ended) {
      data.fill(0);
      const error = new Error(
        this.ended ? "The connection is closing." : "The connection is closed.",
      );
      if (done) queueMicrotask(() => done(error));
      return true;
    }
    this.writingFrom ??= this.now();
    this.ws.send(data, { binary: false, fin: true }, (error?: Error) => {
      data.fill(0);
      done?.(error);
    });
    this.written += data.length;
    // Named at once, so the device answers for it as for any piece.
    this.mark();
    return true;
  }

  private write(text: string, order: boolean, done?: (error?: Error) => void): void {
    if (this.ws.readyState !== WebSocket.OPEN || this.ended) {
      const error = this.ended
        ? new Error("The connection is closing.")
        : new Error("The connection is closed.");
      if (done) queueMicrotask(() => done(error));
      return;
    }
    const data = Buffer.from(text, "utf8");
    const size = this.pieceSize();
    const parted = this.parts && data.length > size;
    if (parted) this.queuePiece({ data: partsHeader(data.length), fin: true, first: true });
    let at = 0;
    do {
      let end = Math.min(at + size, data.length);
      // A piece ends between characters, so each one is whole UTF-8 text.
      while (end < data.length && end > at + 1 && ((data[end] ?? 0) & 0xc0) === 0x80) end--;
      const last = end >= data.length;
      this.queuePiece({
        data: data.subarray(at, end),
        fin: parted || last,
        ...(order ? { order: true as const } : {}),
        ...(at === 0 && !parted ? { first: true as const } : {}),
        ...(last && done ? { done } : {}),
      });
      at = end;
    } while (at < data.length);
    this.pump();
  }

  /**
   * Sends `text` as the last frame the device is written: the frames waiting
   * here that have not begun are dropped, as a close drops them, and `text`
   * follows the frame being written, which still ends whole, so a device
   * that reads parts never reads `text` as a piece. Nothing is written after
   * it, and pings still are, so `whenAnswered` hears the device has it.
   */
  last(text: string): void {
    const at = this.queue.findIndex((piece) => piece.first);
    const dropped = at < 0 ? [] : this.queue.splice(at);
    for (const piece of dropped) this.unqueue(piece);
    this.send(text);
    this.ended = true;
    // Heard only once `ended` holds, so a sender that tries again on hearing it adds nothing behind `text`.
    for (const piece of dropped) piece.done?.(new Error("The connection is closing."));
  }

  /**
   * Runs `go` once nothing waits here to be written, in the order asked:
   * at once when nothing does. A caller with much to send - the home's
   * orders to a computer that runs work, each carrying a piece of a file -
   * joins the queue this way, so however many send at once, only one of
   * them waits here while the rest wait their turn outside, and what waits
   * for the device never grows past one frame and the window. When the
   * connection closes, every `go` still held runs, and a send it makes
   * then hears the connection is closed.
   */
  whenClear(go: () => void): void {
    this.held.push(go);
    this.release();
  }

  /**
   * Runs `go(true)` once the device has answered for every byte sent here so
   * far, waiting or written, or `go(false)` if the connection closes first.
   * The last of those bytes is named by a ping once it is written, so the
   * answer never waits for the heartbeat's.
   */
  whenAnswered(go: (answered: boolean) => void): void {
    if (this.ws.readyState !== WebSocket.OPEN) {
      queueMicrotask(() => go(false));
      return;
    }
    const end = this.written + this.queuedBytes;
    if (this.answered >= end) {
      go(true);
      return;
    }
    this.awaited.push({ end, go });
    this.pump();
  }

  private release(): void {
    if (this.releasing) return;
    this.releasing = true;
    try {
      while (this.held.length && !this.queue.length) (this.held.shift() as () => void)();
    } finally {
      this.releasing = false;
    }
  }

  private queuePiece(piece: Piece): void {
    this.queue.push(piece);
    this.queuedBytes += piece.data.length;
    if (piece.order) this.orderBytes += piece.data.length;
  }

  private unqueue(piece: Piece): void {
    this.queuedBytes -= piece.data.length;
    if (piece.order) this.orderBytes -= piece.data.length;
  }

  /** A ping naming everything written so far: the heartbeat's, and each piece's. */
  mark(): void {
    if (this.ws.readyState !== WebSocket.OPEN) return;
    const n = ++this.lastMark;
    this.marks.push({ n, end: this.written, from: this.writingFrom ?? this.now() });
    this.marked = this.written;
    this.writingFrom = undefined;
    this.ws.ping(String(n));
  }

  private pieceSize(): number {
    return Math.max(this.options.pieceBytes, Math.floor(this.window / 4));
  }

  private pump(): void {
    while (this.queue.length && this.unanswered < this.window) {
      if (this.ws.readyState !== WebSocket.OPEN) return;
      const piece = this.queue.shift() as Piece;
      this.unqueue(piece);
      this.writingFrom ??= this.now();
      this.ws.send(piece.data, { binary: false, fin: piece.fin }, piece.done);
      this.written += piece.data.length;
      if (this.written - this.marked >= this.pieceSize()) this.mark();
    }
    // Held by the window, or awaited: what went out unmarked is named, so an answer comes for it.
    const awaitedUnmarked = this.awaited.some((wait) => wait.end > this.marked);
    if ((this.queue.length || awaitedUnmarked) && this.written > this.marked) this.mark();
    this.release();
  }

  /**
   * A pong answers for its ping and every one before it. A pong that names
   * no ping of this outbox answers for the oldest: a device may answer only
   * its newest ping, never a ping it has not read.
   */
  private answer(data: Buffer): void {
    if (!this.marks.length) return;
    const named = Number(data.toString("utf8"));
    const found = this.marks.findIndex((mark) => mark.n === named);
    const index = found < 0 ? 0 : found;
    const oldest = this.marks[0] as Mark;
    const mark = this.marks[index] as Mark;
    this.marks = this.marks.slice(index + 1);
    const now = this.now();
    const bytes = mark.end - this.answered;
    if (bytes > 0) {
      // The rate these bytes arrived at, from when they began going or the
      // last answer, whichever is later. The window follows it, growing by
      // at most what was answered, as a connection's start does.
      const took = Math.max(1, now - Math.max(this.lastAnswerAt, oldest.from));
      const rate = bytes / took;
      this.window = Math.max(
        this.options.pieceBytes,
        Math.min(rate * this.options.aheadMs, this.window + bytes, this.options.aheadBytes),
      );
      this.answered = mark.end;
      const done = this.awaited.filter((wait) => wait.end <= this.answered);
      this.awaited = this.awaited.filter((wait) => wait.end > this.answered);
      for (const wait of done) wait.go(true);
    }
    this.lastAnswerAt = now;
    this.pump();
  }

  private drop(): void {
    const waiting = this.queue.splice(0);
    this.queuedBytes = 0;
    this.orderBytes = 0;
    for (const piece of waiting)
      piece.done?.(new Error("The connection closed before this was sent."));
    for (const wait of this.awaited.splice(0)) wait.go(false);
    this.release();
  }
}
