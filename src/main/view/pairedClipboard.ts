import { SECRET_COPY_SECONDS, SECRET_COPY_WORDS, type SecretsView } from "@shared/secrets";
import type { SecretClipboard } from "../../core/secrets/clipboard";

type Copied = NonNullable<SecretsView["copied"]>;

export class PairedClipboard {
  private kept: { copied: Copied; timer: NodeJS.Timeout } | undefined;
  private work: Promise<unknown> = Promise.resolve();
  private closed = false;

  constructor(
    private readonly clipboard: SecretClipboard,
    private readonly changed: () => void,
  ) {}

  get copied(): Copied | undefined {
    return this.kept?.copied;
  }

  write(ref: string, value: Buffer): Promise<string | null> {
    return this.run(async () => {
      if (this.closed) return SECRET_COPY_WORDS.unavailable;
      try {
        if (!(await this.clipboard.write(value))) return SECRET_COPY_WORDS.unavailable;
      } catch {
        await this.clearHeld();
        return SECRET_COPY_WORDS.unknown;
      }
      if (this.kept) clearTimeout(this.kept.timer);
      const copied = {
        ref,
        clears: Date.now() + SECRET_COPY_SECONDS * 1000,
        concealed: this.clipboard.concealed,
      };
      const timer = setTimeout(
        () =>
          void this.run(async () => {
            if (this.kept?.copied === copied) await this.clearHeld();
          }),
        SECRET_COPY_SECONDS * 1000,
      );
      timer.unref();
      this.kept = { copied, timer };
      return null;
    });
  }

  clear(): Promise<void> {
    return this.run(() => this.clearHeld());
  }

  close(): void {
    this.closed = true;
    void this.run(async () => {
      if (this.kept) await this.clearHeld();
    });
  }

  private async clearHeld(): Promise<void> {
    if (this.kept) clearTimeout(this.kept.timer);
    this.kept = undefined;
    await this.clipboard.clear().catch(() => undefined);
    if (!this.closed) this.changed();
  }

  private run<T>(work: () => Promise<T>): Promise<T> {
    const next = this.work.then(work);
    this.work = next.catch(() => undefined);
    return next;
  }
}
