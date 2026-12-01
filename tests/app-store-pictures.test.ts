import { cpSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { opaqueRgbPng, storePictures, swiftScript } from "../scripts/app-store-pictures.ts";
import { scratchDir } from "./helpers/scratchDirs.ts";

// INF-7401's approved plan, piece 3: the App Store's pictures come from the phone check as PNGs Apple accepts, which
// have no alpha channel (docs/ios.md, "The pictures"). The conversion is ImageIO's, so it runs on a Mac.

let folder = "";
// Read raw, apart from the conversion: size, alpha channel, a digest of every colour, and colours at named points.
const read = (path: string, ...points: string[]) =>
  JSON.parse(swiftScript("tests/fixtures/app-store/png-pixels.swift", [path, ...points]).stdout);

describe.runIf(process.platform === "darwin")("an App Store picture", () => {
  // Made inside the suite, so the skipped suite off a Mac makes none.
  beforeAll(() => {
    folder = scratchDir("app-store-pictures-");
  });

  it("keeps a simulator picture's size and every colour, with no alpha channel", () => {
    // A picture the phone check took on a simulator, kept with an alpha channel.
    const source = "release-notes/pictures/native-phone-crew-scene-light.png";
    const out = join(folder, "crew.png");
    expect(opaqueRgbPng(source, out)).toEqual({ width: 1344, height: 756 });
    const before = read(source, "400,300", "1000,200");
    const after = read(out, "400,300", "1000,200");
    expect(before.alpha).toBe(true);
    expect(after).toMatchObject({
      width: 1344,
      height: 756,
      alpha: false,
      colours: before.colours,
    });
    // A card's edge and the scene's background, as the source holds them.
    expect([after["400,300"], after["1000,200"]]).toEqual([
      [235, 240, 246],
      [238, 241, 247],
    ]);
  }, 60_000);

  it("refuses a picture with a pixel that is not opaque", () => {
    // The tray icon is a template image, drawn on a transparent ground.
    expect(() => opaqueRgbPng("src/main/assets/trayIcon.png", join(folder, "tray.png"))).toThrow(
      "The picture is not opaque at 0, 0",
    );
  }, 60_000);

  // A set with one picture of the wrong size replaces none of the committed ones.
  it("leaves the committed pictures whole when one picture of the set is refused", async () => {
    const config = JSON.parse(readFileSync("packaging/app-store/app-review.config.json", "utf8"));
    const target = join(folder, "committed");
    cpSync("packaging/app-store/pictures", target, { recursive: true });
    const before = readdirSync(target).map((file) =>
      readFileSync(join(target, file)).toString("base64"),
    );
    // The committed pictures themselves stand in for the store test's screens, but for one picture from another view.
    const exported = new Map(
      ["iphone", "ipad"].map((device) => [
        device,
        new Map(
          ["hero", "crew", "deck", "rigor", "vendor", "automation", "panels", "close"].map(
            (name) => [`store-${name}`, `packaging/app-store/pictures/${device}-${name}.png`],
          ),
        ),
      ]),
    );
    exported
      .get("ipad")
      ?.set("store-close", "release-notes/pictures/native-phone-crew-scene-light.png");
    await expect(storePictures(config, exported, join(folder, "staged"), target)).rejects.toThrow(
      "store-close on the ipad is 1344 x 756, not the App Store's 2752 x 2064",
    );
    expect(
      readdirSync(target).map((file) => readFileSync(join(target, file)).toString("base64")),
    ).toEqual(before);
  }, 120_000);
});
