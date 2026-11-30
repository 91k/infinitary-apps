import * as m from "@shared/i18n/messages.generated";
import type { BrowserMenuPick } from "@shared/taskBrowser";
import { BrowserWindow, Menu, type MenuItemConstructorOptions, type WebContents } from "electron";

/**
 * How long after the menu closes its pick may still arrive: macOS runs a
 * picked item's click after it tells the menu closed.
 */
const PICK_WAIT_MS = 200;

/**
 * The window's own Copy, Paste and Select all for a right click a task's
 * page left to the browser (docs/task-browser.md, "Copy"), at the pointer.
 * Only the person's pick in this menu acts, so the window never reads the
 * clipboard on its own (./security/permissions.ts): Paste pastes into the
 * window, whose task browser view hears it as its own paste and carries
 * the words. Answers the pick, or null when the menu closed with none.
 */
export function showBrowserMenu(sender: WebContents): Promise<BrowserMenuPick | null> {
  const window = BrowserWindow.fromWebContents(sender);
  if (!window) return Promise.resolve(null);
  return new Promise((resolve) => {
    const item = (id: BrowserMenuPick, label: string): MenuItemConstructorOptions => ({
      id,
      label,
      click: () => {
        if (id === "paste" && !sender.isDestroyed()) sender.paste();
        resolve(id);
      },
    });
    Menu.buildFromTemplate([
      item("copy", m.menuBrowserCopy()),
      item("paste", m.menuBrowserPaste()),
      { type: "separator" },
      item("select-all", m.menuBrowserSelectAll()),
    ]).popup({
      window,
      callback: () => setTimeout(() => resolve(null), PICK_WAIT_MS),
    });
  });
}
