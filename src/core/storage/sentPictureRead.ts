import {
  type AttachmentRef,
  attachmentRefSchema,
  type SentPictureOwner,
} from "@shared/attachments";
import { z } from "zod";
import { attachmentsOf } from "./cardThreadRows";
import type { AppDatabase } from "./db";
import { prepared } from "./statements";

/**
 * Pictures you sent (docs/composer.md, "Pictures you sent"): the kept-copy
 * references a captain's record holds, found by that record, for
 * `readSentPicture` (`src/core/sentPictures.ts`).
 */

const refs = z.array(z.unknown());

// i18n-exempt: SQL, never shown to a person
const ASK = "SELECT images_json FROM captain_asks WHERE id = ?";
// i18n-exempt: SQL, never shown to a person
const LINE = "SELECT attachments_json FROM card_messages WHERE id = ? AND who = 'captain'";
// i18n-exempt: SQL, never shown to a person
const CHOICE = `SELECT payload_json FROM card_observations
  WHERE seq = ? AND kind = 'action' AND actor = 'captain'`;
// i18n-exempt: SQL, never shown to a person
const STEER =
  "SELECT data_json FROM task_events WHERE id = ? AND kind = 'steered' AND actor = 'captain'";

/** Each kept-copy reference in a JSON list, skipping entries of any other shape. */
function refsIn(value: unknown): AttachmentRef[] {
  const list = refs.safeParse(value);
  if (!list.success) return [];
  return list.data.flatMap((entry) => {
    const ref = attachmentRefSchema.safeParse(entry);
    return ref.success ? [ref.data] : [];
  });
}

function parsed(json: string | null): unknown {
  if (!json) return undefined;
  try {
    return JSON.parse(json);
  } catch {
    return undefined;
  }
}

/**
 * A message's kept copies (`captain_asks.images_json`), which also holds its
 * pasted text files and, from older builds, a bare picture type.
 */
export function askPictures(json: string | null): AttachmentRef[] {
  return refsIn(parsed(json));
}

/** The kept copies a card choice's field sent (`ChoiceCarriedRecord.pictures`). */
export function choicePictures(payloadJson: string): AttachmentRef[] {
  const payload = parsed(payloadJson) as { carried?: { pictures?: unknown } } | null | undefined;
  return refsIn(payload?.carried?.pictures);
}

/** A steer event's kept copies (`SteerEventData.pictures`). */
export function steerPictures(event: { data: Record<string, unknown> | null }): AttachmentRef[] {
  return refsIn(event.data?.pictures);
}

/** The kept copies a record sent, in order, or undefined when there is no such record. */
export function sentPictureRefs(
  db: AppDatabase,
  owner: SentPictureOwner,
): AttachmentRef[] | undefined {
  switch (owner.kind) {
    case "ask": {
      const row = prepared(db, ASK).get(owner.id) as { images_json: string | null } | undefined;
      return row ? askPictures(row.images_json) : undefined;
    }
    case "card-message": {
      const row = prepared(db, LINE).get(owner.id) as
        | { attachments_json: string | null }
        | undefined;
      return row ? attachmentsOf(row) : undefined;
    }
    case "choice": {
      const row = prepared(db, CHOICE).get(owner.id) as { payload_json: string } | undefined;
      return row ? choicePictures(row.payload_json) : undefined;
    }
    case "steer": {
      const row = prepared(db, STEER).get(owner.id) as { data_json: string | null } | undefined;
      if (!row) return undefined;
      const data = parsed(row.data_json) as { pictures?: unknown } | null | undefined;
      return refsIn(data?.pictures);
    }
  }
}
