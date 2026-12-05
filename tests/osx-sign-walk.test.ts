/**
 * The signer's walk of an app bundle, as `patches/@electron__osx-sign@1.3.3.patch`
 * leaves it. Unpatched, osx-sign checks every file of the bundle for a binary
 * at once, so the process holds about as many files open as the bundle has:
 * packaging the universal app, whose bundled source holds about 14,000 files,
 * failed with EMFILE while signing.
 *
 * The rule, checked over seeded generated bundles: whatever files a bundle
 * holds, the walk finishes under a 256-file limit, macOS's default for a
 * process, and lists exactly what a walk that checks one file at a time lists,
 * in the same order, which is the order the signer signs them in.
 *
 * Each bundle takes the shape of the app's own: a main executable, frameworks
 * and helper apps holding a real Mach-O binary (fsevents, whose darwin build
 * pnpm installs on every platform), and a source tree of the repository's own
 * documents with its fonts and tray icon among them.
 */
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, readdirSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, extname, join, resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { scratchDir } from "./helpers/scratchDirs";

vi.setConfig({ testTimeout: 40_000 });

const require = createRequire(import.meta.url);

function packageDir(...chain: string[]): string {
  let from = require;
  let dir = "";
  for (const name of chain) {
    dir = dirname(from.resolve(`${name}/package.json`));
    from = createRequire(join(dir, "package.json"));
  }
  return dir;
}

/** The signer electron-builder runs, reached through its own dependency graph. */
const OSX_SIGN = packageDir("electron-builder", "app-builder-lib", "@electron/osx-sign");
const osxSignRequire = createRequire(join(OSX_SIGN, "package.json"));
const { isBinaryFileSync } = osxSignRequire("isbinaryfile") as {
  isBinaryFileSync(path: string): boolean;
};

const MACH_O = join(packageDir("vite", "fsevents"), "fsevents.node");
const REPO = resolve(import.meta.dirname, "..");
const DOCS = readdirSync(join(REPO, "docs"))
  .filter((name) => name.endsWith(".md"))
  .map((name) => join(REPO, "docs", name));
const FONTS = join(REPO, "src/renderer/src/design/assets/fonts");
const SOURCE_BINARIES = [
  join(REPO, "src/main/assets/trayIcon.png"),
  ...readdirSync(FONTS).map((name) => join(FONTS, name)),
];

/** macOS's default open-file limit for a process. */
const OPEN_FILE_LIMIT = 256;
const SEED = 0x5eed_1ab5;
const BUNDLES = 8;

function seeded(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface Bundle {
  contents: string;
  files: number;
  machO: string[];
}

function generateBundle(random: () => number): Bundle {
  const between = (low: number, high: number) => low + Math.floor(random() * (high - low + 1));
  const pick = <T>(items: T[]) => items[Math.floor(random() * items.length)] as T;
  const contents = join(scratchDir("infinitary-osx-sign-walk-"), "Test.app", "Contents");
  const machO: string[] = [];
  let files = 0;
  const place = (from: string, to: string) => {
    mkdirSync(dirname(to), { recursive: true });
    copyFileSync(from, to);
    files++;
    if (from === MACH_O) machO.push(to);
  };

  place(pick(DOCS), join(contents, "Info.plist"));
  place(MACH_O, join(contents, "MacOS", "Test"));
  for (let i = between(1, 4); i > 0; i--) {
    const version = join(contents, "Frameworks", `Framework ${i}.framework`, "Versions", "A");
    place(MACH_O, join(version, `Framework ${i}`));
    place(pick(DOCS), join(version, "Resources", "Info.plist"));
  }
  for (let i = between(1, 4); i > 0; i--) {
    const helper = join(contents, "Frameworks", `Test Helper ${i}.app`, "Contents");
    place(MACH_O, join(helper, "MacOS", `Test Helper ${i}`));
    place(pick(DOCS), join(helper, "Info.plist"));
  }
  place(pick(SOURCE_BINARIES), join(contents, "Resources", "app.asar"));

  // Source trees from 300 to 4,800 files, most of them documents in nested folders.
  const sourceFiles = Math.round(300 * 16 ** random());
  const folders = [join(contents, "Resources", "self-source")];
  for (let i = 0; i < sourceFiles; i++) {
    if (random() < 0.08 && folders.length < 400) {
      folders.push(join(pick(folders), `folder-${folders.length}`));
    }
    const from = random() < 0.04 ? pick(SOURCE_BINARIES) : pick(DOCS);
    place(from, join(pick(folders), `file-${i}${extname(from)}`));
  }
  return { contents, files, machO };
}

/** The signer's order checked one file at a time: each folder's files, then an app or framework after everything in it. */
function walkOneAtATime(dir: string): string[] {
  const listed: string[] = [];
  for (const child of readdirSync(dir)) {
    const path = resolve(dir, child);
    const stat = statSync(path);
    if (stat.isFile()) {
      if (isBinaryFileSync(path)) listed.push(path);
    } else if (stat.isDirectory()) {
      listed.push(...walkOneAtATime(path));
      if (extname(path) === ".app" || extname(path) === ".framework") listed.push(path);
    }
  }
  return listed;
}

// Runs in a child whose open-file limit is lowered, soft and hard, since Node
// raises its soft limit to the hard one as it starts. It opens stdout before
// any walk, so it can still report once a walk has used up the limit.
const WALK_UNDER_LIMIT = `
const [utilPath, ...bundles] = process.argv.slice(1);
const { walkAsync } = require(utilPath);
const out = process.stdout;
(async () => {
  const walks = [];
  for (const contents of bundles) {
    try {
      walks.push({ listed: await walkAsync(contents) });
    } catch (error) {
      walks.push({ error: String(error) });
    }
  }
  out.write(JSON.stringify(walks));
})();
`;

describe("osx-sign's walk of an app bundle", () => {
  it(`lists every generated bundle's binaries in signing order under a ${OPEN_FILE_LIMIT}-file limit`, () => {
    const random = seeded(SEED);
    const bundles = Array.from({ length: BUNDLES }, () => generateBundle(random));
    expect(Math.max(...bundles.map((bundle) => bundle.files))).toBeGreaterThan(OPEN_FILE_LIMIT * 4);

    const run = spawnSync(
      "sh",
      [
        "-c",
        `ulimit -n ${OPEN_FILE_LIMIT} && exec "$@"`,
        "sh",
        process.execPath,
        "-e",
        WALK_UNDER_LIMIT,
        join(OSX_SIGN, "dist/cjs/util.js"),
        ...bundles.map((bundle) => bundle.contents),
      ],
      { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 },
    );
    expect(run.status, run.stderr).toBe(0);
    const walks = JSON.parse(run.stdout) as { listed?: string[]; error?: string }[];

    bundles.forEach((bundle, index) => {
      const walk = walks[index];
      const label = `bundle ${index + 1} of ${bundle.files} files`;
      expect(walk?.error, label).toBeUndefined();
      expect(walk?.listed, label).toEqual(walkOneAtATime(bundle.contents));
      for (const path of bundle.machO) expect(walk?.listed, label).toContain(path);
    });
  });
});
