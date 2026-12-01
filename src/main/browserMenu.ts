import * as m from "@shared/i18n/messages.generated";
import type { BrowserMenuPick } from "@shared/taskBrowser";
import {
  BrowserWindow,
  type ContextMenuParams,
  Menu,
  type MenuItemConstructorOptions,
  type PopupOptions,
  type WebContents,
} from "electron";

/**
 * How long after the menu closes its pick may still arrive: macOS runs a
 * picked item's click after it tells the menu closed.
 */
const PICK_WAIT_MS = 200;

/** An item of the window's own edit menu: the task browser's three and the window's Cut. */
export type EditPick = BrowserMenuPick | "cut";

const LABELS: Record<EditPick, () => string> = {
  cut: m.menuEditCut,
  copy: m.menuBrowserCopy,
  paste: m.menuBrowserPaste,
  "select-all": m.menuBrowserSelectAll,
};

/** One row of an edit menu: an item that may be greyed out, or the line before Select all. */
export type WindowMenuRow<P extends EditPick = EditPick> =
  | { pick: P; enabled: boolean }
  | "separator";

/** What a right click in the window tells of the place it landed (Electron's `context-menu` params). */
export type RightClickFacts = Pick<ContextMenuParams, "selectionText" | "isEditable"> & {
  editFlags: Pick<
    ContextMenuParams["editFlags"],
    "canCut" | "canCopy" | "canPaste" | "canSelectAll"
  >;
};

/**
 * The window's right-click menu for where the click landed (docs/keyboard.md,
 * "Copy with the pointer"): a text field's Cut, Copy, Paste and Select all,
 * each as the field's own edit flags allow; Copy alone over selected words
 * anywhere else; and no menu, an empty list, for a click on nothing selected.
 */
export function windowMenuRows(facts: RightClickFacts): WindowMenuRow[] {
  const flags = facts.editFlags;
  if (facts.isEditable)
    return [
      { pick: "cut", enabled: flags.canCut },
      { pick: "copy", enabled: flags.canCopy },
      { pick: "paste", enabled: flags.canPaste },
      "separator",
      { pick: "select-all", enabled: flags.canSelectAll },
    ];
  if (facts.selectionText.trim()) return [{ pick: "copy", enabled: true }];
  return [];
}

/**
 * The one native edit menu both right-click menus pop, the window's own and
 * the task browser's: `rows` in the shared words, each picked item handed to
 * `onPick`, popped over `window` with `placement`.
 */
function popEditMenu<P extends EditPick>(
  window: BrowserWindow,
  rows: WindowMenuRow<P>[],
  onPick: (pick: P) => void,
  placement: Omit<PopupOptions, "window"> = {},
): void {
  Menu.buildFromTemplate(
    rows.map(
      (row): MenuItemConstructorOptions =>
        row === "separator"
          ? { type: "separator" }
          : {
              id: row.pick,
              label: LABELS[row.pick](),
              enabled: row.enabled,
              click: () => onPick(row.pick),
            },
    ),
  ).popup({ window, ...placement });
}

/**
 * Shows the window's own menu for a right click the page left to it, which
 * Electron otherwise answers with none. A view that draws its own menu (the
 * picture viewer, the task's Browser tab) or keeps the right click for itself
 * (the knowledge graph) cancels the page's `contextmenu`, so Electron never
 * tells this one. Each pick runs the window's own edit command in the frame
 * holding focus, which the right click gave the frame it landed in, so the
 * window never reads the clipboard on its own (./security/permissions.ts).
 */
export function followWindowMenu(win: BrowserWindow): void {
  const contents = win.webContents;
  const run: Record<EditPick, () => void> = {
    cut: () => contents.cut(),
    copy: () => contents.copy(),
    paste: () => contents.paste(),
    "select-all": () => contents.selectAll(),
  };
  contents.on("context-menu", (_event, params) => {
    const rows = windowMenuRows(params);
    if (rows.length === 0) return;
    // Shift+F10 or the menu key on Windows and Linux opens it at the selection, not the pointer.
    const keyboard = params.menuSourceType === "keyboard";
    popEditMenu(
      win,
      rows,
      (pick) => {
        if (!contents.isDestroyed()) run[pick]();
      },
      { ...(keyboard ? { x: params.x, y: params.y } : {}), sourceType: params.menuSourceType },
    );
  });
}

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
    const rows: WindowMenuRow<BrowserMenuPick>[] = [
      { pick: "copy", enabled: true },
      { pick: "paste", enabled: true },
      "separator",
      { pick: "select-all", enabled: true },
    ];
    popEditMenu(
      window,
      rows,
      (pick) => {
        if (pick === "paste" && !sender.isDestroyed()) sender.paste();
        resolve(pick);
      },
      { callback: () => setTimeout(() => resolve(null), PICK_WAIT_MS) },
    );
  });
}

/**
 * The card's Copy beside Annotate (docs/card-threads.md, "Pointing at a
 * card"): the window's own copy command, the one its copy key runs, in the
 * frame holding focus, which the press leaves on the card's frame.
 */
export function copyInWindow(sender: WebContents): { ok: true } {
  if (!sender.isDestroyed()) sender.copy();
  return { ok: true };
}
