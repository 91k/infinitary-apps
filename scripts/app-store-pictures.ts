/**
 * The App Store's pictures of the phone app: the phone check's `sample` part, run on the store's picture sizes
 * (`PHONE_STORE_SIZES`), keeps a picture at each step; this takes the ones the App Store settings name, as opaque RGB
 * PNGs Apple accepts, into the listing's picture folder (docs/ios.md, "App Store releases").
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

/** The sample part's picture behind a store file: `iphone-home.png` is the iPhone's `sample-home`. */
export function storePictureSource(displayType: string, file: string): { device: "iphone" | "ipad"; picture: string } {
  const device = STORE_DEVICES[displayType];
  if (!device) throw new Error(`No phone check device takes ${displayType} pictures`);
  const name = new RegExp(`^${device}-([a-z-]+)\\.png$`).exec(file)?.[1];
  if (!name) throw new Error(`${file} is not named ${device}-<sample picture>.png`);
  return { device, picture: `sample-${name}` };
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
      const name = suggestedHumanReadableName && /^(sample-[a-z-]+?)(?:_\d+)*(?:_[0-9A-F-]{36})?\.png$/.exec(suggestedHumanReadableName)?.[1];
      if (exportedFileName && name) {
        if (found.has(name)) throw new Error(`The sample part kept ${name} twice`);
        found.set(name, exportedFileName);
      }
      Object.values(value).forEach(visit);
    }
  };
  visit(manifest);
  return found;
}

/** Puts the pictures the settings name, from the sample part's exported ones, into `target`. Every picture is converted
 * and checked in `staged` first, so a refusal leaves the committed set whole. */
export function storePictures(config: AppStoreConfig, exported: Map<string, Map<string, string>>, staged: string, target: string): Set<string> {
  mkdirSync(staged, { recursive: true });
  const kept = new Set<string>();
  for (const spec of config.listing.screenshotSpecs) {
    for (const file of spec.files) {
      const { device, picture } = storePictureSource(spec.displayType, file);
      const source = exported.get(device)?.get(picture);
      if (!source) throw new Error(`The ${device}'s sample part kept no ${picture} picture`);
      const converted = opaqueRgbPng(source, join(staged, file));
      if (converted.width !== spec.width || converted.height !== spec.height)
        throw new Error(`${picture} on the ${device} is ${converted.width} x ${converted.height}, not the App Store's ${spec.width} x ${spec.height}`);
      kept.add(file);
      console.log(`${file} from the ${device}'s ${picture}`);
    }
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
  if (gate.status !== 0) throw new Error("The sample part failed on the store's picture sizes; its pictures stay where they were");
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
  const kept = storePictures(config, exported, join(evidence, "store"), target);
  const stale = readdirSync(target).filter((file) => file.endsWith(".png") && !kept.has(file));
  if (stale.length) console.log(`Pictures the App Store settings no longer name, left for you to remove: ${stale.join(", ")}`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) await main();
