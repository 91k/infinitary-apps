import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { loadYamlFile } from "./helpers/releaseWorkflows";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

describe("Tailscale helper release contract", () => {
  it("ships the Tailscale helper's third-party license texts beside the app's licenses", () => {
    const parsed = loadYamlFile("electron-builder.yml") as {
      extraResources?: Array<{ from?: unknown; to?: unknown }>;
    };
    const entries = (parsed.extraResources ?? []).map((entry) => ({
      from: entry.from,
      to: entry.to,
    }));
    const from = "tailscale-helper/THIRD_PARTY_LICENSES.txt";
    expect(entries).toContainEqual({ from, to: "licenses/Tailscale-helper-LICENSES.txt" });
    const text = readFileSync(join(root, from), "utf8");
    expect(text).toContain("tailscale.com");
    expect(text).toContain("wireguard-go");
    expect(text).toContain("gvisor");
    expect(text).toContain("Caleb Spare");
  });
});
