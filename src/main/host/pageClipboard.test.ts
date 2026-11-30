import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Which clipboards a carried copy key may empty and put back
 * (docs/task-browser.md, "Copy"): only what it can put back as it was. The
 * stand-in is the Mac's pasteboard as Electron reads it: its raw types, of
 * which Electron lists only the ones Chromium knows.
 */

const pasteboard = new Map<string, string>();
const CHARSET = "<meta charset='utf-8'>";
/** The raw types Electron names, by the name it lists them under. */
const LISTED: Record<string, string> = {
  "public.utf8-plain-text": "text/plain",
  "public.html": "text/html",
  "public.rtf": "text/rtf",
};
const RTF = "public.rtf";

vi.mock("electron", () => ({
  clipboard: {
    // As Chromium names forms on a Mac: HTML whenever RTF is there.
    availableFormats: () => [
      ...new Set(
        [...pasteboard.keys()].flatMap((type) =>
          type === RTF ? ["text/rtf", "text/html"] : (LISTED[type] ?? []),
        ),
      ),
    ],
    has: (type: string) => pasteboard.has(type) || (type === "public.html" && pasteboard.has(RTF)),
    readBuffer: (type: string) => Buffer.from(pasteboard.get(type) ?? ""),
    readText: () => pasteboard.get("public.utf8-plain-text") ?? "",
    // As Chromium reads HTML on a Mac: the RTF made HTML, else the plain words, when it holds none.
    readHTML: () =>
      pasteboard.get("public.html") ??
      (pasteboard.has(RTF) ? `<p>${pasteboard.get(RTF)}</p>` : undefined) ??
      pasteboard.get("public.utf8-plain-text") ??
      "",
    readRTF: () => pasteboard.get(RTF) ?? "",
    readImage: () => ({ isEmpty: () => true }),
    clear: () => pasteboard.clear(),
    write: (data: { text?: string; html?: string; rtf?: string }) => {
      pasteboard.clear();
      if (data.text) pasteboard.set("public.utf8-plain-text", data.text);
      if (data.rtf) pasteboard.set(RTF, data.rtf);
      // As Chromium writes HTML on a Mac.
      if (data.html) pasteboard.set("public.html", `${CHARSET}${data.html}`);
    },
  },
}));

// The raw types above are the Mac's, which the put-back asks for only there.
vi.mock("@core/platform", () => ({ hostPlatform: () => "darwin" }));
const { systemClipboard } = await import("./pageClipboard");

beforeEach(() => pasteboard.clear());

describe("a carried copy key's put-back", () => {
  it("puts back the words and formatting the clipboard held, as they were", () => {
    pasteboard.set("public.utf8-plain-text", "meeting at noon");
    pasteboard.set("public.html", `${CHARSET}<b>meeting at noon</b>`);
    const putBack = systemClipboard.keep();
    systemClipboard.clear();
    putBack?.();
    expect(Object.fromEntries(pasteboard)).toEqual({
      "public.utf8-plain-text": "meeting at noon",
      "public.html": `${CHARSET}<b>meeting at noon</b>`,
    });
  });

  it("puts back a clipboard of plain words with only its words", () => {
    pasteboard.set("public.utf8-plain-text", "line one\nline <two>");
    const putBack = systemClipboard.keep();
    systemClipboard.clear();
    putBack?.();
    expect(Object.fromEntries(pasteboard)).toEqual({
      "public.utf8-plain-text": "line one\nline <two>",
    });
  });

  it("puts back rich text with no HTML without adding any", () => {
    pasteboard.set("public.utf8-plain-text", "meeting at noon");
    pasteboard.set(RTF, "{\\rtf1 {\\b meeting} at noon}");
    const putBack = systemClipboard.keep();
    systemClipboard.clear();
    putBack?.();
    expect(Object.fromEntries(pasteboard)).toEqual({
      "public.utf8-plain-text": "meeting at noon",
      [RTF]: "{\\rtf1 {\\b meeting} at noon}",
    });
  });

  it("never takes a clipboard holding only another program's own form", () => {
    pasteboard.set("com.example.sketch.layers", "three layers");
    expect(systemClipboard.keep()).toBeUndefined();
  });

  it("never takes a secret a password manager marked concealed", () => {
    pasteboard.set("public.utf8-plain-text", "correct horse battery staple");
    pasteboard.set("org.nspasteboard.ConcealedType", "");
    expect(systemClipboard.keep()).toBeUndefined();
  });

  it("never takes words marked transient", () => {
    pasteboard.set("public.utf8-plain-text", "a one-time code");
    pasteboard.set("org.nspasteboard.TransientType", "");
    expect(systemClipboard.keep()).toBeUndefined();
  });
});
