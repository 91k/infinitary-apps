import { describe, expect, it } from "vitest";
import { tmpUserData } from "../../../tests/helpers/migrations";
import { keepImages } from "../attachments";
import { addCardMessagePictures } from "./cardMigrations";
import { CardStore } from "./cardStore";
import { openDatabase } from "./db";
import { MIGRATIONS } from "./migrations";

// INF-7521's approved plan, part 1, item 4: a reply typed under the first
// mate's own card before its line kept its pictures takes them from the
// message that names that line; a reply to a crewmate saved before has no
// record naming its copy and keeps its words line alone.

const RED =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==";
const LINE = "Which one\n[attached 1 picture: IMG_2041.png]";

describe("linking older card replies to their pictures", () => {
  it("links a first mate reply from its message and leaves a crewmate reply as it was", () => {
    const dir = tmpUserData();
    const older = openDatabase(dir, MIGRATIONS.indexOf(addCardMessagePictures));
    const add = older.prepare(
      "INSERT INTO card_messages (card_id, who, text, at) VALUES (?, ?, ?, ?)",
    );
    const toFirstmate = Number(add.run("card-fm-1", "captain", LINE, 1).lastInsertRowid);
    const toCrewmate = Number(add.run("card-t1-1", "captain", LINE, 2).lastInsertRowid);
    const answer = Number(
      add.run("card-fm-1", "firstmate", "That is the plan picker.", 3).lastInsertRowid,
    );
    const [ref] = keepImages("older-reply-1", [
      { mimeType: "image/png", data: RED, name: "IMG_2041.png" },
    ]);
    // The message column holds the ref beside a pasted text file, as a message saved then did.
    const pasted = {
      kind: "text",
      name: "notes.txt",
      path: "/x/notes.txt",
      bytes: 4,
      sha256: "0".repeat(64),
    };
    older
      .prepare(
        `INSERT INTO captain_asks (id, at, text, images_json, turn_state, typed_card_id, typed_line)
         VALUES (?, ?, ?, ?, 'done', ?, ?)`,
      )
      .run("ask-1", 1, LINE, JSON.stringify([ref, pasted]), "card-fm-1", toFirstmate);
    older.close();

    const db = openDatabase(dir);
    const store = new CardStore(db);
    const [line, reply] = store.messages("card-fm-1");
    expect(line).toMatchObject({ id: toFirstmate, text: LINE });
    expect(line?.sent).toEqual({
      owner: { kind: "card-message", id: toFirstmate },
      pictures: [{ id: ref?.id, name: "IMG_2041.png", mimeType: "image/png", bytes: ref?.bytes }],
    });
    expect(reply).toMatchObject({ id: answer });
    expect(reply?.sent).toBeUndefined();
    const [crewmateLine] = store.messages("card-t1-1");
    expect(crewmateLine).toEqual({
      id: toCrewmate,
      cardId: "card-t1-1",
      who: "captain",
      text: LINE,
      at: 2,
    });
    db.close();
  });
});
