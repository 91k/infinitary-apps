import type { KeyChord } from "./keyboardCommands";
import { chordsOverlap, reservedKeys } from "./keymap";

/**
 * Windows' own keys, so the card overlay can refuse one (docs/card-overlay.md),
 * the Windows counterpart of ./macSystemShortcuts.ts. Windows refuses a
 * system-wide key another program registered (`RegisterHotKey`), which the
 * app reads as taken; it does not refuse the keys below, which Windows
 * answers itself before any program or which every Windows app answers, so
 * the overlay checks these itself.
 */

/** The keys Windows itself answers, whatever program is in front. */
const WINDOWS_KEYS: readonly KeyChord[] = [
  { key: "Tab", alt: true },
  { key: "Tab", alt: true, shift: true },
  { key: "Tab", alt: true, ctrl: true },
  { key: "F4", alt: true },
  { key: "Escape", alt: true },
  { key: "Escape", alt: true, shift: true },
  { key: " ", alt: true },
  { key: "Escape", ctrl: true },
  { key: "Escape", ctrl: true, shift: true },
  { key: "Delete", ctrl: true, alt: true },
  { key: "PrintScreen", alt: true },
];

/**
 * Whether `chord` is one of Windows' own keys: any chord with the Windows
 * key, which Explorer keeps (Win+L, Win+D, Win+G, Win+Tab and the rest)
 * and gaming keyboards turn off in game mode; one of `WINDOWS_KEYS`; or a
 * key every app answers, such as Ctrl+C, Ctrl+V, Ctrl+Z and Ctrl+A
 * (`reservedKeys("ctrl")`), which held system-wide would stop working in
 * every app. The Ctrl+Alt keys on that list are a Linux desktop's (a
 * terminal, a text console), not Windows', so they stay free here.
 */
export function isWindowsOwnKey(chord: KeyChord): boolean {
  if (chord.meta) return true;
  if (WINDOWS_KEYS.some((own) => chordsOverlap(chord, own))) return true;
  return reservedKeys("ctrl").some(
    ({ chord: own }) => !(own.ctrl && own.alt) && chordsOverlap(chord, own),
  );
}
