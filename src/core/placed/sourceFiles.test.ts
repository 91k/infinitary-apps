import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { sendSourceFile } from "./sourceFiles";
import type { WorkDevices } from "./workDevices";

// INF-8051's review: a picture is named by the digest its message recorded, so the other
// computer verifies the bytes it receives against that digest, not one read as it is sent.
describe("a file sent to another computer's hand-over folder", () => {
  it("is verified there against the digest its sender names", async () => {
    const file = join(scratchDir("infinitary-source-file-"), "screen.png");
    writeFileSync(file, "the picture as the message kept it");
    const recorded = createHash("sha256").update(readFileSync(file)).digest("hex");
    writeFileSync(file, "the picture changed since");
    const ask = vi.fn(async () => ({ file: "/mini/temp/handover/screen.png", complete: true }));
    await sendSourceFile(
      { ask } as unknown as WorkDevices,
      "mini",
      "task-1",
      "screen.png",
      file,
      "handover",
      undefined,
      recorded,
    );
    expect(ask).toHaveBeenCalledWith("mini", "inf:session:source-file", [
      expect.objectContaining({ sha256: recorded, into: "handover" }),
    ]);
  });
});
