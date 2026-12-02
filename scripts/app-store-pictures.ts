/**
 * The App Store's pictures of the phone app (docs/ios.md, "The pictures"): the launch video's and landing page's words
 * above a real screen of the app. The phone check's store test (`PHONE_STORE_TEST`), run on the store's picture sizes
 * (`PHONE_STORE_SIZES`), keeps each screen; this draws each picture the App Store settings name around its screen, at
 * the store's exact size, and keeps it as an opaque RGB PNG Apple accepts in the listing's picture folder.
 *
 *   node scripts/app-store-pictures.ts --evidence <folder outside the working copy>
 */
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

const ROOT = resolve(import.meta.dirname, "..");
export const APP_STORE_CONFIG = join(ROOT, "packaging/app-store/app-review.config.json");

type ScreenshotSpec = { displayType: string; width: number; height: number; files: string[] };
export type AppStoreConfig = {
  listing: { sourcePath: string[]; screenshotDirectory: string[]; screenshotSpecs: ScreenshotSpec[]; localizations: { locale: string; sourcePath: string[] }[] };
  [key: string]: unknown;
};

/** Which phone check device takes each App Store picture size. */
export const STORE_DEVICES: Readonly<Record<string, "iphone" | "ipad">> = { APP_IPHONE_67: "iphone", APP_IPAD_PRO_3GEN_129: "ipad" };

/** The words on each picture, the launch video's and the landing page's unchanged: a No line or a line under the
 * headline, never both. The pictures stay English in every language's listing (docs/ios.md, "The pictures"). */
export type StoreWords = { no?: string; headline: string; under?: string };
export const STORE_PICTURES: Readonly<Record<string, StoreWords>> = {
  hero: { headline: "Your own AI studio", under: "Run agents at extreme velocity." },
  crew: { no: "No sessions to babysit.", headline: "One first mate orchestrates all your work." },
  deck: { no: "No walls of text.", headline: "Decisions come back as a deck of cards." },
  rigor: { no: "No diffs to review.", headline: "The crew presents risks, proof and architecture." },
  vendor: { no: "No vendor lock-in.", headline: "Your computers. Your AI subscriptions." },
  automation: { headline: "Automate repetitive work.", under: "Give your chores to your first mate and watch it get done." },
  panels: { headline: "Make it personal.", under: "Custom widgets that turn Infinitary into exactly what you need." },
  close: { headline: "Free and open source.", under: "macOS, Linux, Windows and mobile." },
};

/** The store test's screen and the words behind a store file: `iphone-hero.png` is the iPhone's `store-hero`. */
export function storePictureSource(displayType: string, file: string): { device: "iphone" | "ipad"; picture: string; words: StoreWords } {
  const device = STORE_DEVICES[displayType];
  if (!device) throw new Error(`No phone check device takes ${displayType} pictures`);
  const name = new RegExp(`^${device}-([a-z-]+)\\.png$`).exec(file)?.[1];
  const words = name ? STORE_PICTURES[name] : undefined;
  if (!name || !words) throw new Error(`${file} is not named ${device}-<${Object.keys(STORE_PICTURES).join(" | ")}>.png`);
  return { device, picture: `store-${name}`, words };
}

/** A Swift script's run. The interpreter leaves its build folders in its temporary folder, so it gets one of its own,
 * removed after. */
export function swiftScript(script: string, args: string[]) {
  const scratch = mkdtempSync(join(tmpdir(), "app-store-swift-"));
  try { return spawnSync("xcrun", ["swift", script, ...args], { encoding: "utf8", env: { ...process.env, TMPDIR: scratch } }); }
  finally { rmSync(scratch, { recursive: true, force: true }); }
}

/** Apple's form of a store picture, through ImageIO (scripts/app-store-opaque.swift): an opaque PNG with no alpha
 * channel, the same size and colours; it refuses a picture with a pixel that is not opaque. */
export function opaqueRgbPng(source: string, out: string): { width: number; height: number } {
  const run = swiftScript(join(ROOT, "scripts/app-store-opaque.swift"), [source, out]);
  if (run.status !== 0) throw new Error(run.stderr.trim() || `${source} could not be made opaque`);
  const png = readFileSync(out);
  return { width: png.readUInt32BE(16), height: png.readUInt32BE(20) };
}

type Attachment = { exportedFileName?: string; suggestedHumanReadableName?: string };

/** The exported attachment `xcresulttool export attachments` kept for each picture name (`picture(_:)`'s names). */
export function exportedPictures(manifest: unknown): Map<string, string> {
  const found = new Map<string, string>();
  const visit = (value: unknown) => {
    if (Array.isArray(value)) value.forEach(visit);
    else if (value && typeof value === "object") {
      const { exportedFileName, suggestedHumanReadableName } = value as Attachment;
      const name = suggestedHumanReadableName && /^(store-[a-z-]+?)(?:_\d+)*(?:_[0-9A-F-]{36})?\.png$/.exec(suggestedHumanReadableName)?.[1];
      if (exportedFileName && name) {
        if (found.has(name)) throw new Error(`The store test kept ${name} twice`);
        found.set(name, exportedFileName);
      }
      Object.values(value).forEach(visit);
    }
  };
  visit(manifest);
  return found;
}

/**
 * Where the words and the screen sit, in points of a picture drawn at `scale` pixels a point, as the approved plan's
 * preview drew them: the words' top, the No line's, headline's and under line's sizes and the headline's width, and
 * the screen's window: its left and top edge, the screen's size in it and its corner. The window is centred, its
 * screen scaled down whole, never cropped.
 */
type StoreLayout = { width: number; height: number; scale: number; top: number; no: number; headline: number; under: number;
  measure: number; window: { left: number; top: number; scale: number; radius: number } };
export const STORE_LAYOUTS: Readonly<Record<"iphone" | "ipad", StoreLayout>> = {
  iphone: { width: 440, height: 956, scale: 3, top: 64, no: 15, headline: 33, under: 17, measure: 392,
    window: { left: 59.4, top: 222, scale: 0.73, radius: 34 } },
  ipad: { width: 1376, height: 1032, scale: 2, top: 52, no: 21, headline: 52, under: 26, measure: 1200,
    window: { left: 165.1, top: 200, scale: 0.76, radius: 22 } },
};

const FONTS = join(ROOT, ".claude/skills/infinitary-design/assets/fonts");
const escape = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** One picture's page: the launch video's background, its soft cyan glow, the words, and the screen in a window with a
 * one-pixel line and rounded corners, as the video frames its recordings. */
export function storePicturePage(words: StoreWords, screen: string, layout: StoreLayout): string {
  // Inline, since a page set from a string may load no file.
  const font = (file: string) => `data:font/woff2;base64,${readFileSync(join(FONTS, file)).toString("base64")}`;
  const w = layout.window;
  return `<!doctype html><html><head><meta charset="utf-8"><style>
@font-face{font-family:"Space Grotesk";font-weight:300 700;src:url("${font("spacegrotesk-latin.woff2")}") format("woff2")}
@font-face{font-family:"JetBrains Mono";font-weight:100 800;src:url("${font("jetbrainsmono-normal-latin.woff2")}") format("woff2")}
html,body{margin:0;width:${layout.width}px;height:${layout.height}px;overflow:hidden;background:#05070d}
body{position:relative;font-family:"Space Grotesk",sans-serif;-webkit-font-smoothing:antialiased}
.glow{position:absolute;inset:0;background:radial-gradient(ellipse 70% 48% at 50% 64%,rgba(127,220,255,.11),rgba(127,220,255,0) 70%)}
.words{position:absolute;left:0;right:0;top:${layout.top}px;display:flex;flex-direction:column;align-items:center;text-align:center}
.no{font-family:"JetBrains Mono",monospace;color:#7fdcff;font-size:${layout.no}px;margin-bottom:${layout.no * 0.8}px;white-space:nowrap}
.headline{font-weight:600;letter-spacing:-.045em;line-height:1.07;color:#e9eef8;font-size:${layout.headline}px;max-width:${layout.measure}px;text-wrap:balance}
.under{color:#7fdcff;font-weight:500;letter-spacing:-.02em;line-height:1.2;font-size:${layout.under}px;margin-top:${layout.under * 0.6}px;max-width:${layout.measure}px;text-wrap:balance}
.window{position:absolute;left:${w.left}px;top:${w.top}px;width:${layout.width * w.scale}px;height:${layout.height * w.scale}px;border-radius:${w.radius}px;overflow:hidden;background:#05070d;
  box-shadow:0 0 0 1px rgba(150,180,255,.30),0 24px 70px rgba(0,0,0,.65),0 0 90px rgba(127,220,255,.10)}
.window img{display:block;width:100%;height:100%}
</style></head><body><div class="glow"></div><div class="words">${words.no ? `<div class="no">${escape(words.no)}</div>` : ""}<div class="headline">${escape(words.headline)}</div>${words.under ? `<div class="under">${escape(words.under)}</div>` : ""}</div>
<div class="window"><img src="data:image/png;base64,${readFileSync(screen).toString("base64")}" alt=""></div></body></html>`;
}

/** Draws each picture's page at its exact pixel size with Playwright's Chromium, once every font has loaded. */
export async function composeStorePictures(pictures: { words: StoreWords; screen: string; out: string; device: "iphone" | "ipad" }[]) {
  const { chromium } = await import("@playwright/test");
  const browser = await chromium.launch();
  try {
    for (const picture of pictures) {
      const layout = STORE_LAYOUTS[picture.device];
      const page = await browser.newPage({ viewport: { width: layout.width, height: layout.height }, deviceScaleFactor: layout.scale });
      await page.setContent(storePicturePage(picture.words, picture.screen, layout), { waitUntil: "load" });
      // A face loads only once text uses it, so each is loaded by name, the No line's too on a picture without one.
      const fonts = await page.evaluate(async () => {
        const faces = ["600 10px 'Space Grotesk'", "500 10px 'Space Grotesk'", "10px 'JetBrains Mono'"];
        await Promise.all(faces.map((face) => document.fonts.load(face)));
        await document.fonts.ready;
        return faces.map((face) => document.fonts.check(face));
      });
      if (fonts.includes(false)) throw new Error(`${picture.out}: the pictures' fonts did not load`);
      await page.screenshot({ path: picture.out, omitBackground: false });
      await page.close();
    }
  } finally {
    await browser.close();
  }
}

/** Puts the pictures the settings name, drawn around the store test's exported screens, into `target`. Every picture is
 * drawn, converted and checked in `staged` first, so a refusal leaves the committed set whole. */
export async function storePictures(config: AppStoreConfig, exported: Map<string, Map<string, string>>, staged: string, target: string): Promise<Set<string>> {
  mkdirSync(staged, { recursive: true });
  const pictures = config.listing.screenshotSpecs.flatMap((spec) => spec.files.map((file) => {
    const { device, picture, words } = storePictureSource(spec.displayType, file);
    const screen = exported.get(device)?.get(picture);
    if (!screen) throw new Error(`The ${device}'s store test kept no ${picture} picture`);
    // The window holds the screen whole at the store's own proportions, so a screen of another size would be stretched.
    // An iPad on its side keeps its screens' pixels upright and names their turn in the PNG, which Chromium applies, so
    // such a screen's pixels are the store's size turned.
    const png = readFileSync(screen);
    const [width, height] = [png.readUInt32BE(16), png.readUInt32BE(20)];
    const turned = width === spec.height && height === spec.width;
    if (!turned && (width !== spec.width || height !== spec.height))
      throw new Error(`${picture} on the ${device} is ${width} x ${height}, not the App Store's ${spec.width} x ${spec.height}`);
    return { spec, file, device, picture, words, screen, out: join(staged, `drawn-${file}`) };
  }));
  await composeStorePictures(pictures);
  const kept = new Set<string>();
  for (const { spec, file, device, picture, out } of pictures) {
    const converted = opaqueRgbPng(out, join(staged, file));
    if (converted.width !== spec.width || converted.height !== spec.height)
      throw new Error(`${file} is ${converted.width} x ${converted.height}, not the App Store's ${spec.width} x ${spec.height}`);
    kept.add(file);
    console.log(`${file} around the ${device}'s ${picture}`);
  }
  mkdirSync(target, { recursive: true });
  for (const file of kept) copyFileSync(join(staged, file), join(target, file));
  return kept;
}

async function main() {
  const { values } = parseArgs({ options: { evidence: { type: "string" } } });
  if (!values.evidence) throw new Error("Pass --evidence with a folder outside the working copy");
  const evidence = resolve(values.evidence);
  const config = JSON.parse(readFileSync(APP_STORE_CONFIG, "utf8")) as AppStoreConfig;
  const gate = spawnSync(process.execPath, [join(ROOT, "scripts/test-phone.ts"), "--store-sizes", "--part", "sample",
    "--device", "iphone", "--device", "ipad", "--evidence", join(evidence, "check")], { stdio: "inherit" });
  if (gate.status !== 0) throw new Error("The store test failed on the store's picture sizes; the pictures stay where they were");
  const exported = new Map<string, Map<string, string>>();
  for (const device of ["iphone", "ipad"]) {
    const bundle = join(evidence, "check", device, "sample", "phone.xcresult");
    const folder = join(evidence, "pictures", device);
    mkdirSync(folder, { recursive: true });
    const run = spawnSync("xcrun", ["xcresulttool", "export", "attachments", "--path", bundle, "--output-path", folder], { stdio: "inherit" });
    if (run.status !== 0) throw new Error(`No pictures could be exported from the ${device}'s result`);
    const names = exportedPictures(JSON.parse(readFileSync(join(folder, "manifest.json"), "utf8")));
    exported.set(device, new Map([...names].map(([name, file]) => [name, join(folder, file)])));
  }
  const target = join(ROOT, ...config.listing.screenshotDirectory);
  const kept = await storePictures(config, exported, join(evidence, "store"), target);
  const stale = readdirSync(target).filter((file) => file.endsWith(".png") && !kept.has(file));
  if (stale.length) console.log(`Pictures the App Store settings no longer name, left for you to remove: ${stale.join(", ")}`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) await main();
