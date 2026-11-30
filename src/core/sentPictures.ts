import type { SentPictureOwner, SentPictureRead } from "@shared/attachments";
import { AttachmentUnavailableError, loadImages } from "./attachments";
import type { AppDatabase } from "./storage/db";
import { sentPictureRefs } from "./storage/sentPictureRead";

/**
 * Pictures you sent (docs/composer.md, "Pictures you sent"): one picture a
 * captain's record sent, read back from its kept copy for a view
 * (`inf:pictures:sent`). The reference comes from the record itself, never
 * from the view, so a view can name only a picture the captain sent, and no
 * view learns where a copy lives.
 */

/**
 * Picture `number` (from 1) of what `owner` sent: its bytes once its copy
 * matches the size, digest and type recorded when it was kept, or gone or
 * changed when it does not. A record or number that names no picture is
 * refused, so a view cannot probe for copies.
 */
export function readSentPicture(
  db: AppDatabase,
  owner: SentPictureOwner,
  number: number,
): SentPictureRead {
  const ref = sentPictureRefs(db, owner)?.[number - 1];
  if (!ref) throw new Error("No picture was sent there.");
  try {
    const [image] = loadImages([ref]);
    if (!image) throw new Error("No picture was sent there.");
    return { state: "ready", mimeType: ref.mimeType, data: image.data };
  } catch (caught) {
    if (!(caught instanceof AttachmentUnavailableError)) throw caught;
    return { state: caught.reason === "missing" ? "gone" : "changed" };
  }
}
