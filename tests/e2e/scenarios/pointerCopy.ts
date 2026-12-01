import type { Scenario } from "../mockProvider";

/** The first mate's card a journey selects words in to copy them with the pointer. */
export const POINTER_COPY_PROMPT = "Show the release-check summary";
export const POINTER_COPY_TITLE = "The release check failed on the Windows installer";
/**
 * Longer than a note's excerpt (240 characters, `src/shared/cardNotes.ts`), so a Copy that wrote
 * the excerpt would cut it short.
 */
export const POINTER_COPY_PARAGRAPH =
  "The Windows installer step stopped after the signing tool answered that the timestamp server did not respond, so the release check marked the installer failed even though every journey passed on the Windows PC; running the check again once the timestamp server answers should be enough, and no code needs to change for it.";
const BODY = `<p>${POINTER_COPY_PARAGRAPH}</p><p>Nothing else in the release waits on it.</p>`;

export function pointerCopy(): Scenario {
  return () =>
    ({ isFirstmate, wantsStream, latestUserTail, hasToolResults }) => {
      if (!wantsStream || hasToolResults || !isFirstmate) return undefined;
      if (!latestUserTail.includes(POINTER_COPY_PROMPT)) return undefined;
      return {
        calls: [
          {
            name: "emit_card",
            args: { id: "pointer-copy", title: POINTER_COPY_TITLE, body: BODY, actions: [] },
          },
        ],
      };
    };
}
