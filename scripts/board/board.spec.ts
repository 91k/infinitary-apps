// The local scoreboard (docs/testing.md, "The local scoreboard"): the built
// app's launch times, its processes at rest and the model requests two typed
// messages cost, on this Mac, with the stand-in model in a throwaway home.
// It measures and prints; it grades nothing.
import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { type ElectronApplication, expect, type Page, test } from "@playwright/test";
import electronPath from "electron";
import { openDatabase } from "../../src/core/storage/db";
import { RUN_MARKER, RunMarkerSchema } from "../../src/main/runCommand";
import { scratchDir } from "../../tests/helpers/scratchDirs";
import { launchClaudeSeat } from "../../tests/e2e/claudeSeat";
import { waitForFirstmateIdle } from "../../tests/e2e/crew";
import { type LaunchedApp, launchApp } from "../../tests/e2e/launch";
import { type MockProviderServer, startMockProvider } from "../../tests/e2e/mockProvider";
import { seedProject } from "../../tests/e2e/projectSeed";
import { promptInput, TASK_PROMPT_SELECTOR } from "../../tests/e2e/prompt";
import {
  type ServiceManagerStandIn,
  serviceManagerStandIn,
} from "../../tests/e2e/serviceManagerStandIn";
import { focusOn, pressKey } from "../../tests/e2e/windowKeys";
import {
  type ProcessRow,
  processTable,
  readingBetween,
  snapshot,
  totalOf,
  treeOf,
} from "./processes";
import {
  READ_FILES,
  READ_PROJECT_ID,
  READ_PROJECT_NAME,
  READ_QUESTION,
  readQuestion,
} from "./readQuestion";
import { type RequestReading, requestReading, requestsTotal } from "./requests";

/** Launches of each kind; the printed number is their median. */
const LAUNCHES = 5;
/** The stretch each reading at rest covers. */
const REST_MS = 60_000;
/** How long the app is left alone before a reading at rest starts. */
const SETTLE_MS = 15_000;
/** How long a typed letter may take to show before the launch reads as never. */
const LETTER_LIMIT_MS = 30_000;
/** A message's requests are over once none arrives for this long. */
const QUIET_MS = 3_000;
/** The first letter of the first message a person types. */
const LETTER = "h";
const HELLO = "hi";

test.skip(process.platform !== "darwin", "the scoreboard reads macOS's own process figures");

const median = (values: readonly number[]) => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)] ?? null;
};
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

type LaunchReading = { firstFrameMs: number | null; letterMs: number | null; clicked: boolean };

/**
 * When the window's process started, on the wall clock: every launch time
 * is measured from it, so the harness's own preparation is never counted.
 */
function processStartedAt(app: ElectronApplication): Promise<number> {
  return app.evaluate(() => Date.now() - process.uptime() * 1000);
}

/** The window's first frame, on the wall clock, from its page's own paint record. */
function firstFrameAt(page: Page): Promise<number | null> {
  return page.evaluate(() => {
    const paint =
      performance.getEntriesByName("first-paint")[0] ??
      performance.getEntriesByName("first-contentful-paint")[0];
    return paint ? performance.timeOrigin + paint.startTime : null;
  });
}

/**
 * A person types the first letter of a message as soon as the window is
 * there: the letter goes to the window as a key from the keyboard does,
 * through the main process, again every 50 ms until the message box shows
 * it. A box that is there and enabled but does not hold the keys is clicked
 * first, as a person would, and the reading says so.
 */
async function letterShownAt(
  app: ElectronApplication,
  page: Page,
): Promise<{ at: number | null; clicked: boolean }> {
  await page.evaluate(
    ({ selector, letter }) => {
      const mark = window as unknown as { boardLetter?: number };
      delete mark.boardLetter;
      document.addEventListener(
        "input",
        (event) => {
          const box = event.target as HTMLTextAreaElement;
          if (mark.boardLetter || !box.matches?.(selector) || !box.value.includes(letter)) return;
          requestAnimationFrame(() => {
            mark.boardLetter ??= performance.timeOrigin + performance.now();
          });
        },
        true,
      );
    },
    { selector: TASK_PROMPT_SELECTOR, letter: LETTER },
  );
  const box = promptInput(page);
  let clicked = false;
  const deadline = performance.now() + LETTER_LIMIT_MS;
  while (performance.now() < deadline) {
    const state = await box.evaluate(
      (field: HTMLTextAreaElement) => ({
        enabled: !field.disabled && !field.readOnly,
        focused: field.ownerDocument.activeElement === field,
      }),
      undefined,
      { timeout: 1_000 },
    );
    if (state.enabled && !state.focused && !clicked) {
      await box.click({ timeout: 1_000 }).catch(() => {});
      clicked = true;
    }
    await app.evaluate(({ BrowserWindow }, keyCode) => {
      const contents = (
        BrowserWindow.getAllWindows().find((win) => win.webContents.getURL().startsWith("file:")) ??
        BrowserWindow.getAllWindows()[0]
      )?.webContents;
      contents?.sendInputEvent({ type: "keyDown", keyCode });
      contents?.sendInputEvent({ type: "char", keyCode });
      contents?.sendInputEvent({ type: "keyUp", keyCode });
    }, LETTER);
    await wait(50);
    const at = await page.evaluate(
      () => (window as unknown as { boardLetter?: number }).boardLetter ?? null,
    );
    if (at !== null) {
      await box.fill("");
      return { at, clicked };
    }
  }
  return { at: null, clicked };
}

async function timedLaunch(
  open: () => Promise<LaunchedApp>,
): Promise<{ launched: LaunchedApp; reading: LaunchReading }> {
  const launched = await open();
  const startedAt = await processStartedAt(launched.app);
  const frame = await firstFrameAt(launched.page);
  const letter = await letterShownAt(launched.app, launched.page);
  return {
    launched,
    reading: {
      firstFrameMs: frame === null ? null : Math.round(frame - startedAt),
      letterMs: letter.at === null ? null : Math.round(letter.at - startedAt),
      clicked: letter.clicked,
    },
  };
}

function summary(readings: readonly LaunchReading[]) {
  const frames = readings.flatMap((r) => (r.firstFrameMs === null ? [] : [r.firstFrameMs]));
  const letters = readings.flatMap((r) => (r.letterMs === null ? [] : [r.letterMs]));
  return {
    firstFrameMs: median(frames),
    letterMs: letters.length === readings.length ? median(letters) : null,
    letterNeededClick: readings.some((r) => r.clicked),
    launches: readings,
  };
}

/** The process that holds the data folder for the window: the run it started or opened beside. */
function runPid(userDataDir: string): number {
  return RunMarkerSchema.parse(JSON.parse(readFileSync(join(userDataDir, RUN_MARKER), "utf8"))).pid;
}

/** Whether the app's page reads itself as hidden, as a covered or minimized window's does. */
async function pageHidden(app: ElectronApplication): Promise<boolean> {
  const hidden = await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0]?.webContents.executeJavaScript("document.hidden"),
  );
  return hidden === true;
}

async function restReading(app: ElectronApplication, roots: { window: number; run: number }) {
  const processes: ProcessRow[] = treeOf([roots.window, roots.run], processTable());
  const roles = new Map([
    [roots.window, "window"],
    [roots.run, "run"],
  ]);
  const pids = processes.map((p) => p.pid);
  await wait(SETTLE_MS);
  const before = snapshot(pids);
  await wait(REST_MS);
  const after = snapshot(pids);
  const readings = readingBetween(before, after, processes, roles);
  return { pageHidden: await pageHidden(app), total: totalOf(readings), processes: readings };
}

/** Puts the app's window in front, shown and focused, as a person's app is while they look at it. */
async function inFront(app: ElectronApplication): Promise<void> {
  await app.evaluate(({ app: electronApp, BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows()[0];
    win?.show();
    win?.focus();
    electronApp.focus({ steal: true });
  });
}

/**
 * Covers the app's window with another program's window over the whole
 * screen, as another app in front of it does; the cover is a program of its
 * own, so none of its processes is counted.
 */
function coverWindow(): { stop: () => void } {
  const dir = scratchDir("infinitary-board-cover-");
  writeFileSync(
    join(dir, "main.js"),
    `const { app, BrowserWindow, screen } = require("electron");
app.whenReady().then(() => {
  const { bounds } = screen.getPrimaryDisplay();
  const win = new BrowserWindow({ ...bounds, frame: false, backgroundColor: "#808080", alwaysOnTop: true });
  win.loadURL("about:blank");
  app.focus({ steal: true });
});`,
  );
  writeFileSync(
    join(dir, "package.json"),
    JSON.stringify({ name: "board-cover", main: "main.js" }),
  );
  const child = spawn(electronPath as unknown as string, [dir], { stdio: "ignore" });
  return { stop: () => child.kill() };
}

/**
 * The window's main entry for the scoreboard: Playwright's Electron loader
 * turns off Chromium's backgrounding of covered and hidden windows, and its
 * throttling of their timers, for every app it launches, so a hidden page
 * would read as shown and keep drawing. This entry takes those switches out
 * again before the app starts, as a person's launch has none of them, then
 * starts the built app (`tests/e2e/launch.ts`, `shippedChromiumEntry`, is
 * the same kind of entry).
 */
function boardEntry(): string {
  const appDir = process.cwd();
  const entry = join(scratchDir("infinitary-board-entry-"), "entry.mjs");
  writeFileSync(
    entry,
    `import { app } from "electron";
for (const name of ${JSON.stringify(PLAYWRIGHT_BACKGROUND_SWITCHES)}) app.commandLine.removeSwitch(name);
app.setAppPath(${JSON.stringify(appDir)});
await import(${JSON.stringify(pathToFileURL(join(appDir, "out/main/index.js")).href)});
`,
  );
  return entry;
}

const PLAYWRIGHT_BACKGROUND_SWITCHES = [
  "disable-backgrounding-occluded-windows",
  "disable-renderer-backgrounding",
  "disable-background-timer-throttling",
];

/** The launch times, and the processes at rest with the window in front and covered. */
async function launchAndRest() {
  const provider = await startMockProvider();
  const userDataDir = scratchDir("infinitary-board-");
  const homeDir = scratchDir("infinitary-board-home-");
  const standIns: ServiceManagerStandIn[] = [];
  const entry = boardEntry();
  const open = () => {
    const standIn = serviceManagerStandIn(homeDir);
    standIns.push(standIn);
    return () =>
      launchApp({
        userDataDir,
        homeDir,
        entry,
        reuseMockProvider: provider,
        // The keys a new profile starts on, as a person's first launch has them.
        keys: "new-profile",
        env: { ...standIn.env, INFINITARY_WINDOW_STARTS_RUN: "1" },
      });
  };
  const endRun = () => standIns.at(-1)?.stopAll();
  try {
    // A first launch makes the profile and warms the disk; it is not counted.
    const warm = await open()();
    await waitForFirstmateIdle(warm.page, 60_000);
    await warm.close();
    endRun();

    // Cold: no run in the background, so the window starts one.
    const cold: LaunchReading[] = [];
    for (let n = 0; n < LAUNCHES; n += 1) {
      const { launched, reading } = await timedLaunch(open());
      cold.push(reading);
      await waitForFirstmateIdle(launched.page, 60_000);
      await launched.close();
      endRun();
    }

    // Relaunch: the run kept from the window before, as quitting the window leaves it.
    const kept = open();
    const first = await kept();
    await waitForFirstmateIdle(first.page, 60_000);
    await first.close();
    const relaunch: LaunchReading[] = [];
    let last: LaunchedApp | undefined;
    for (let n = 0; n < LAUNCHES; n += 1) {
      const { launched, reading } = await timedLaunch(kept);
      relaunch.push(reading);
      if (n < LAUNCHES - 1) await launched.close();
      else last = launched;
    }
    if (!last) throw new Error("no relaunch to read at rest");
    try {
      await waitForFirstmateIdle(last.page, 60_000);
      const roots = { window: last.app.process().pid ?? 0, run: runPid(userDataDir) };
      await inFront(last.app);
      const front = await restReading(last.app, roots);
      // A Mac whose screen is locked or asleep never tells a window it is
      // covered; there the window is minimized instead, which hides its page
      // the same way, and the reading names which it was.
      const cover = coverWindow();
      try {
        const coveredAt = performance.now();
        while (!(await pageHidden(last.app)) && performance.now() - coveredAt < 5_000)
          await wait(250);
        const how = (await pageHidden(last.app)) ? "covered" : "minimized";
        if (how === "minimized")
          await last.app.evaluate(({ BrowserWindow }) =>
            BrowserWindow.getAllWindows()[0]?.minimize(),
          );
        const covered = { how, ...(await restReading(last.app, roots)) };
        return {
          launch: { cold: summary(cold), relaunch: summary(relaunch) },
          rest: { front, covered },
        };
      } finally {
        cover.stop();
      }
    } finally {
      await last.close();
    }
  } finally {
    for (const standIn of standIns) {
      try {
        standIn.stopAll();
      } catch {
        // A stand-in already stopped has nothing left to end.
      }
    }
    await provider.close();
  }
}

/** The project the read question names, with its two files committed. */
function seedReadProject(userDataDir: string): void {
  const repoDir = join(userDataDir, READ_PROJECT_NAME);
  const git = (...args: string[]) =>
    execFileSync("git", ["-C", repoDir, ...args], { stdio: "pipe" });
  mkdirSync(join(repoDir, "src"), { recursive: true });
  execFileSync("git", ["init", "--initial-branch=main", repoDir], { stdio: "pipe" });
  git("config", "user.name", "Board");
  git("config", "user.email", "board@localhost");
  for (const [path, text] of Object.entries(READ_FILES)) writeFileSync(join(repoDir, path), text);
  git("add", ".");
  git("commit", "-m", "init");
  const db = openDatabase(userDataDir);
  try {
    seedProject(db, { id: READ_PROJECT_ID, name: READ_PROJECT_NAME, path: repoDir, runsOn: null });
  } finally {
    db.close();
  }
}

/** Waits until no request has arrived for QUIET_MS and the first mate is idle. */
async function quiet(page: Page, provider: MockProviderServer): Promise<void> {
  let count = -1;
  await expect
    .poll(
      async () => {
        const now = provider.allRequestBodies().length;
        const settled = now === count;
        count = now;
        if (!settled) return false;
        await waitForFirstmateIdle(page, 60_000);
        return provider.allRequestBodies().length === now;
      },
      { timeout: 180_000, intervals: [QUIET_MS] },
    )
    .toBe(true);
}

/** Every request one typed message caused, from its Enter until the app is quiet again. */
async function requestsFor(
  page: Page,
  provider: MockProviderServer,
  words: string,
  done: () => Promise<number | undefined> = async () => undefined,
) {
  await quiet(page, provider);
  const from = provider.allRequestBodies().length;
  const input = promptInput(page);
  await focusOn(input);
  await input.fill(words);
  await pressKey(input, "Enter");
  const answeredAt = await done();
  await quiet(page, provider);
  const readings: RequestReading[] = provider
    .allRequestBodies()
    .slice(from, answeredAt)
    .map(requestReading);
  return { total: requestsTotal(readings), requests: readings };
}

/**
 * The read question is answered once its crewmate has ended its turn; the
 * requests it caused are those until then. The first mate hears the
 * crewmate's report later, at a time of the app's own choosing, so a wake
 * after the answer is not counted.
 */
async function readAnswered(
  provider: MockProviderServer,
  finished: () => boolean,
): Promise<number> {
  const deadline = performance.now() + 180_000;
  while (performance.now() < deadline) {
    if (finished()) return provider.allRequestBodies().length;
    await wait(1_000);
  }
  const asked = provider.allRequestBodies().map((body) => requestReading(body).kind);
  throw new Error(`The read question's crewmate never finished. Requests: ${asked.join(", ")}.`);
}

/**
 * The requests a hello and the read question cost, with the first mate on
 * the seat named: Claude through its own client, or the stand-in's own
 * provider through Pi.
 */
async function messages(seat: "claude" | "pi") {
  const question = readQuestion();
  const provider = await startMockProvider({ scenarios: [question.scenario] });
  const open = (userDataDir?: string) =>
    seat === "claude"
      ? launchClaudeSeat({ mockProvider: provider, ...(userDataDir ? { userDataDir } : {}) })
      : launchApp({ reuseMockProvider: provider, ...(userDataDir ? { userDataDir } : {}) });
  try {
    // The first launch makes the profile, and the seat; the project is
    // added while the app is closed, as its one writer requires.
    const first = await open();
    const userDataDir = first.userDataDir;
    const homeDir = first.homeDir;
    await waitForFirstmateIdle(first.page, 60_000);
    await first.close();
    seedReadProject(userDataDir);
    const launched =
      seat === "claude"
        ? await launchClaudeSeat({ mockProvider: provider, userDataDir, homeDir })
        : await open(userDataDir);
    try {
      const hello = await requestsFor(launched.page, provider, HELLO);
      const read = await requestsFor(launched.page, provider, READ_QUESTION, () =>
        readAnswered(provider, question.finished),
      );
      return { hello, read };
    } finally {
      await launched.close();
    }
  } finally {
    await provider.close();
  }
}

function machine() {
  const sysctl = (name: string) =>
    execFileSync("sysctl", ["-n", name], { encoding: "utf8" }).trim();
  return {
    model: sysctl("hw.model"),
    chip: sysctl("machdep.cpu.brand_string"),
    memoryGB: Math.round(Number(sysctl("hw.memsize")) / 1024 ** 3),
    macOS: execFileSync("sw_vers", ["-productVersion"], { encoding: "utf8" }).trim(),
  };
}

/**
 * The parts to read, all of them unless INFINITARY_BOARD_PARTS names some,
 * comma-separated: launch (with the readings at rest), claude, pi.
 */
const PARTS = new Set(
  (process.env.INFINITARY_BOARD_PARTS || "launch,claude,pi").split(",").map((part) => part.trim()),
);

test("the scoreboard", async () => {
  test.setTimeout(30 * 60_000);
  const board: Record<string, unknown> = {
    commit: execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim(),
    machine: machine(),
  };
  // Each part is printed as it finishes, so a part that fails leaves the others' numbers.
  const read = async <T>(name: string, part: () => Promise<T>): Promise<T> => {
    const result = await part();
    console.error(`[board] ${name}: ${JSON.stringify(result)}`);
    return result;
  };
  if (PARTS.has("launch")) Object.assign(board, await read("launch", launchAndRest));
  const requests: Record<string, unknown> = {};
  for (const seat of ["claude", "pi"] as const)
    if (PARTS.has(seat)) requests[seat] = await read(seat, () => messages(seat));
  board.requests = requests;
  const text = `${JSON.stringify(board, null, 2)}\n`;
  writeFileSync(test.info().outputPath("board.json"), text);
  if (process.env.INFINITARY_BOARD_OUT) writeFileSync(process.env.INFINITARY_BOARD_OUT, text);
});
