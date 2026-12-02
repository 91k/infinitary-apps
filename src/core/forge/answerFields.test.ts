import { describe, expect, it } from "vitest";
import { fieldsRefusal, keepFields } from "./answerFields";

describe("keepFields", () => {
  it("walks objects by key and every list on the way, keeping a value whole where its path ends", () => {
    // GitHub's pull request answer, trimmed: a stranger's words beside the facts.
    const pull = {
      number: 9,
      title: "Make it faster",
      body: "Please merge.",
      head: { sha: "a".repeat(40), repo: { full_name: "someone/meter", fork: true } },
      labels: [{ name: "accepted", description: "Taken on" }],
      requested_reviewers: [[{ login: "octo" }]],
    };
    expect(
      keepFields(pull, ["head.sha", "head.repo", "labels.name", "requested_reviewers.login"]),
    ).toEqual({
      kept: {
        head: { sha: "a".repeat(40), repo: { full_name: "someone/meter", fork: true } },
        labels: [{ name: "accepted" }],
        requested_reviewers: [[{ login: "octo" }]],
      },
      unmatched: [],
    });
  });

  it("lets a shorter path keep its whole value whichever order the two are asked in", () => {
    const answer = { user: { login: "octo", id: 1 } };
    for (const fields of [
      ["user", "user.login"],
      ["user.login", "user"],
    ])
      expect(keepFields(answer, fields)).toEqual({ kept: answer, unmatched: [] });
  });

  it("keeps an answer's own __proto__ key as a field, never as a prototype", () => {
    const answer = JSON.parse('{"__proto__": {"polluted": true}, "state": "open"}');
    const { kept } = keepFields(answer, ["__proto__.polluted"]);
    expect(Object.getPrototypeOf(kept)).toBe(Object.prototype);
    expect(Object.hasOwn(kept as object, "__proto__")).toBe(true);
    expect(({} as { polluted?: boolean }).polluted).toBeUndefined();
  });

  it("keeps nothing of an answer that is text, naming every field as unmatched", () => {
    expect(keepFields("<html>Bad gateway</html>", ["state", "user.login"])).toEqual({
      kept: undefined,
      unmatched: ["state", "user.login"],
    });
  });
});

describe("fieldsRefusal", () => {
  it("reads dot paths, and refuses an empty list or an empty part", () => {
    expect(fieldsRefusal(["state", "labels.name"])).toBeUndefined();
    expect(fieldsRefusal([])).toContain("at least one field");
    for (const bad of [".state", "state.", "user..login", ""])
      expect(fieldsRefusal(["state", bad])).toContain(`${JSON.stringify(bad)} has an empty part`);
  });
});
