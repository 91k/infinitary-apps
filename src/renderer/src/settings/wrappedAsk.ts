/**
 * The Open Wrapped command's ask for Usage's Wrapped view (docs/usage.md,
 * "Wrapped"). The command does not wait for the milestone row, which draws
 * only once the usage summary answers: a Usage tab that mounts takes a
 * waiting ask, and one already open hears it at once.
 */
let waiting = false;
const listeners = new Set<() => void>();

/** Asks Usage to show Wrapped: now, when the tab is open, else as it opens. */
export function askWrapped(): void {
  if (listeners.size === 0) {
    waiting = true;
    return;
  }
  for (const listener of listeners) listener();
}

/** Whether an ask waited for the tab to open, which it consumes. */
export function takeWrappedAsk(): boolean {
  const was = waiting;
  waiting = false;
  return was;
}

/** Hears each later ask while the tab is open. */
export function onWrappedAsk(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
