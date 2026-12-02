import { describe, expect, it } from "vitest";
import { CARD_OVERLAY_DEFAULT_KEY } from "./cardOverlay";
import { isWindowsOwnKey } from "./windowsSystemShortcuts";

// Intent: INF-7335's approved plan, change 1 - on Windows the overlay refuses Windows' own keys
// "as the system's (Windows-key shortcuts, Alt+Tab, Alt+F4, Alt+Esc, Ctrl+Esc, Ctrl+Shift+Esc,
// Ctrl+Alt+Delete and keys every app answers, such as Ctrl+C)", while Ctrl+Shift+O stays free.

describe("Windows' own keys", () => {
  it("are every chord with the Windows key", () => {
    expect(isWindowsOwnKey({ key: "l", meta: true })).toBe(true);
    expect(isWindowsOwnKey({ key: "g", meta: true })).toBe(true);
    expect(isWindowsOwnKey({ key: "o", meta: true, ctrl: true, shift: true })).toBe(true);
  });

  it("are the keys Windows answers before any program", () => {
    expect(isWindowsOwnKey({ key: "F4", alt: true })).toBe(true);
    expect(isWindowsOwnKey({ key: "Escape", alt: true })).toBe(true);
    expect(isWindowsOwnKey({ key: "Escape", ctrl: true })).toBe(true);
    expect(isWindowsOwnKey({ key: "Escape", ctrl: true, shift: true })).toBe(true);
    expect(isWindowsOwnKey({ key: "Delete", ctrl: true, alt: true })).toBe(true);
    expect(isWindowsOwnKey({ key: "Tab", alt: true })).toBe(true);
  });

  it("are the keys every app answers, such as copy, paste, undo and select all", () => {
    expect(isWindowsOwnKey({ key: "c", ctrl: true })).toBe(true);
    expect(isWindowsOwnKey({ key: "v", ctrl: true })).toBe(true);
    expect(isWindowsOwnKey({ key: "z", ctrl: true })).toBe(true);
    expect(isWindowsOwnKey({ key: "a", ctrl: true })).toBe(true);
  });

  it("leave the overlay's own key and a Linux desktop's Ctrl+Alt keys free", () => {
    expect(isWindowsOwnKey(CARD_OVERLAY_DEFAULT_KEY)).toBe(false);
    expect(isWindowsOwnKey({ key: "o", ctrl: true, alt: true })).toBe(false);
    expect(isWindowsOwnKey({ key: "t", ctrl: true, alt: true })).toBe(false);
    expect(isWindowsOwnKey({ key: "F2", ctrl: true, alt: true })).toBe(false);
  });
});
