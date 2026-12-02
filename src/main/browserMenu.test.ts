import { describe, expect, it, vi } from "vitest";
import { type RightClickFacts, windowMenuRows } from "./browserMenu";

vi.mock("electron", () => ({ BrowserWindow: {}, Menu: {} }));

/**
 * Intent: INF-7969's approved plan, part pointer-copy: the window's right-click menu offers Copy
 * over selected words, Cut, Copy, Paste and Select all in a text field as its edit flags allow,
 * and no menu over nothing selected. Each reading is Electron's own `context-menu` facts, read in
 * the app's window from a right click on that place.
 */
describe("the window's right-click menu", () => {
  it("offers Copy alone over words selected in a card", () => {
    const words: RightClickFacts = {
      selectionText: "The Windows installer step stopped after the signing tool answered",
      isEditable: false,
      editFlags: { canCut: false, canCopy: true, canPaste: false, canSelectAll: true },
    };
    expect(windowMenuRows(words)).toEqual([{ pick: "copy", enabled: true }]);
  });

  it("offers no menu over a card with nothing selected", () => {
    const nothing: RightClickFacts = {
      selectionText: "",
      isEditable: false,
      editFlags: { canCut: false, canCopy: false, canPaste: false, canSelectAll: true },
    };
    expect(windowMenuRows(nothing)).toEqual([]);
  });

  it("offers a text field's four edits, greying out what its flags refuse", () => {
    const field: RightClickFacts = {
      selectionText: "",
      isEditable: true,
      editFlags: { canCut: false, canCopy: false, canPaste: false, canSelectAll: true },
    };
    expect(windowMenuRows(field)).toEqual([
      { pick: "cut", enabled: false },
      { pick: "copy", enabled: false },
      { pick: "paste", enabled: false },
      "separator",
      { pick: "select-all", enabled: true },
    ]);
  });
});
