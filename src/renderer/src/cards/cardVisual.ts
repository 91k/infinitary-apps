import { keysOf } from "@shared/keyboard";
import { useEffect } from "react";
import { create } from "zustand";
import { installedBindings } from "../design/core/installedKeys";
import { controllerOf } from "../plugins/frames/frameFocus";
import { offersPointAt } from "./annotationBridge";
import { bringIntoView, shownStageEntry } from "./cardFind";

/**
 * Picking words in the shown card's body by keys, Vim's visual mode
 * (docs/keyboard.md, "Selecting words by keys"). The body's bridge keeps
 * the selection and hears every key while the mode is on
 * (`FRAME_VISUAL_SCRIPT`); the window starts it, keeps its moving end in
 * sight and draws the mode strip (`NextKeysHint`).
 */

export type CardVisualState = {
  /** The body the mode is on in, or null while it is off. */
  frame: HTMLIFrameElement | null;
  /** Vim's word, line and part keys move too: `cards.select-words` has a key used when not typing. */
  vim: boolean;
  /** Enter opens the note popover: the body is a card's that offers Point at. */
  annotate: boolean;
};

export const useCardVisual = create<CardVisualState>(() => ({
  frame: null,
  vim: false,
  annotate: false,
}));

/** The words picked are read from a body: the one holding focus in the shown entry, else its card's. */
export function shownBodyFrame(): HTMLIFrameElement | null {
  const entry = shownStageEntry();
  if (!entry) return null;
  const active = document.activeElement;
  if (active instanceof HTMLIFrameElement && entry.contains(active) && controllerOf(active))
    return active;
  const body = entry.querySelector<HTMLIFrameElement>("[data-card-body] iframe");
  return body && controllerOf(body) ? body : null;
}

/** The scroller boxes holding the frame cut off what is out of sight: the top of what shows, in the frame. */
function sightIn(frame: HTMLIFrameElement): { top: number; page: number } {
  const rect = frame.getBoundingClientRect();
  const scale = frame.offsetWidth ? rect.width / frame.offsetWidth : 1;
  let top = Math.max(rect.top, 0);
  let bottom = Math.min(rect.bottom, window.innerHeight);
  for (let at = frame.parentElement; at && at !== document.body; at = at.parentElement) {
    const overflow = getComputedStyle(at).overflowY;
    if (overflow !== "auto" && overflow !== "scroll" && overflow !== "hidden") continue;
    const box = at.getBoundingClientRect();
    top = Math.max(top, box.top + at.clientTop);
    bottom = Math.min(bottom, box.top + at.clientTop + at.clientHeight);
  }
  return {
    top: Math.max(0, (top - rect.top) / (scale || 1)),
    page: Math.max(1, (bottom - top) / (scale || 1)),
  };
}

/**
 * `cards.select-words`: starts the mode in the shown body, or ends it with
 * its selection cleared when it is on already, as Vim's v does. Point at on
 * that card hands over to it, starting on the lit part's first word.
 */
export function selectCardWords(): void {
  const on = useCardVisual.getState().frame;
  if (on) {
    endCardVisual();
    return;
  }
  const frame = shownBodyFrame();
  const controller = frame ? controllerOf(frame) : null;
  if (!frame || !controller) return;
  const cardId = shownStageEntry()?.getAttribute("data-stage-entry-id") ?? "";
  const vim = keysOf(installedBindings(), "cards.select-words").some(
    (key) => key.when === "not-typing",
  );
  useCardVisual.setState({
    frame,
    vim,
    annotate: !!frame.closest("[data-card-body]") && offersPointAt(cardId),
  });
  controller.update({
    onVisualExit: () => {
      if (useCardVisual.getState().frame === frame) useCardVisual.setState({ frame: null });
    },
    onVisualMoved: (box) => {
      if (useCardVisual.getState().frame !== frame) return;
      const rect = frame.getBoundingClientRect();
      const scale = frame.offsetWidth ? rect.width / frame.offsetWidth : 1;
      const top = rect.top + box.top * scale;
      bringIntoView(frame, top, top + box.height * scale);
    },
  });
  // A body drawn again, as a theme change can draw it, starts with no mode and no words selected.
  frame.addEventListener(
    "load",
    () => {
      if (useCardVisual.getState().frame === frame) useCardVisual.setState({ frame: null });
    },
    { once: true },
  );
  if (document.activeElement !== frame) frame.focus({ preventScroll: true });
  controller.visual({ vim, ...sightIn(frame) });
}

/** Ends the mode with its selection cleared. */
export function endCardVisual(): void {
  const { frame } = useCardVisual.getState();
  if (!frame) return;
  useCardVisual.setState({ frame: null });
  if (frame.isConnected) controllerOf(frame)?.visual(null);
}

/**
 * The window's side: the mode ends once its body is no longer the shown
 * entry's, as when another card or tab is shown or the card is paged away.
 */
export function useCardVisualStage(entryKey: string | undefined): void {
  useEffect(() => {
    if (entryKey === undefined) return;
    const { frame } = useCardVisual.getState();
    if (frame && !(frame.isConnected && shownStageEntry()?.contains(frame))) endCardVisual();
  }, [entryKey]);
}
