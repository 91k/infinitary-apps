/**
 * The one line every browser command's Node trace waits in, whichever helper
 * starts it (letGoCardTrace.ts, ubuntuNowTrace.ts). Each trace ends by
 * removing every scratch folder in this process, so a trace that ended beside
 * another would delete the folders the other still runs on.
 */
let line: Promise<void> = Promise.resolve();

/** Waits until no other trace runs, and gives the call that frees the line once this one ends. */
export async function takeLine(): Promise<() => void> {
  const before = line;
  let free = () => {};
  line = new Promise((resolve) => {
    free = resolve;
  });
  await before;
  return free;
}
