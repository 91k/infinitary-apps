import { z } from "zod";
import { TURN_IMAGES_MAX, turnImageSchema } from "./cards.ts";

/**
 * A whole set of pictures in one message (`docs/composer.md`, "Paste and
 * limits"). A message takes pictures up to `MESSAGE_PICTURES_MAX_BYTES`
 * together, each at most `TURN_IMAGE_MAX_BYTES`, with no count of its own:
 * the first `TURN_IMAGES_MAX`, the most one model request carries, ride with
 * the words, and a crewmate gets the rest as copies in its task's hand-over
 * folder, named by path. Every later request of a session sends its pictures
 * again, so the riding count stays small however many the message took.
 */

/**
 * What one message takes in pictures together, before base64: about 33 MB as
 * base64, within one connection frame (`CONNECTION_MAX_FRAME_BYTES`, 64 MB).
 * With four pasted files beside them a message can run past a frame, and a
 * view then sends it as several (`src/core/connection/stagedText.ts`).
 */
export const MESSAGE_PICTURES_MAX_BYTES = 25 * 1024 * 1024;

/** A picture's size before base64, read from its base64 text. */
export function base64Bytes(data: string): number {
  const padding = data.endsWith("==") ? 2 : data.endsWith("=") ? 1 : 0;
  return Math.max(0, Math.floor((data.length * 3) / 4) - padding);
}

/** What a message's pictures weigh together, before base64. */
export function picturesBytes(images: readonly { data: string }[]): number {
  return images.reduce((sum, image) => sum + base64Bytes(image.data), 0);
}

/** Whether a message's pictures fit what one message takes. */
export function picturesFit(images: readonly { data: string }[]): boolean {
  return picturesBytes(images) <= MESSAGE_PICTURES_MAX_BYTES;
}

/** The core's refusal of a set that does not fit, in the words its schema answers. */
// i18n-exempt: a schema's refusal, which a window never shows; its own notice says the bound
export const PICTURE_SET_REFUSAL = `A message takes pictures up to ${MESSAGE_PICTURES_MAX_BYTES / (1024 * 1024)} MB together.`;

/** The pictures one message takes: turn images whose size together fits the budget. */
export const messagePicturesSchema = z
  .array(turnImageSchema)
  .refine(picturesFit, { message: PICTURE_SET_REFUSAL });

/**
 * The pictures a message's box takes from `items`, in order, after the ones it
 * `held` and the `reserved` pictures it already carries besides them (a
 * reply's marked pictures, whose drawing waits for the send). With `sets`,
 * each that still fits the budget is taken; without, only up to
 * `TURN_IMAGES_MAX` in all. `refused` says some were left out.
 */
export function takeWithinBudget<T extends { data: string }>(
  held: readonly { data: string }[],
  items: readonly T[],
  sets: boolean,
  reserved = 0,
): { taken: T[]; refused: boolean } {
  if (!sets) {
    const taken = items.slice(0, Math.max(0, TURN_IMAGES_MAX - held.length - reserved));
    return { taken, refused: taken.length < items.length };
  }
  let room = MESSAGE_PICTURES_MAX_BYTES - picturesBytes(held);
  const taken: T[] = [];
  for (const item of items) {
    const bytes = base64Bytes(item.data);
    if (bytes > room) continue;
    room -= bytes;
    taken.push(item);
  }
  return { taken, refused: taken.length < items.length };
}

/**
 * Whether a message holding `count` pictures that weigh `bytes` together,
 * marked ones included, can go: with `sets` within the budget, else up to
 * `TURN_IMAGES_MAX`.
 */
export function messagePicturesGo(count: number, bytes: number, sets: boolean): boolean {
  return sets ? bytes <= MESSAGE_PICTURES_MAX_BYTES : count <= TURN_IMAGES_MAX;
}

/** A message's pictures, split into those that ride with its words and the rest. */
export function ridingAndMore<T>(pictures: readonly T[]): { riding: T[]; more: T[] } {
  return { riding: pictures.slice(0, TURN_IMAGES_MAX), more: pictures.slice(TURN_IMAGES_MAX) };
}
