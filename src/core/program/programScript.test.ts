import { describe, expect, it } from "vitest";
import { callDigest, namedPremiumUnasked, programRefusal } from "./programScript";

// INF-799 piece 2, the captain's Approve and build on "Plan task-graph
// programs, typed results first": a program is filed only when the host can
// run it, and a refused one files nothing; the journal keys each call by
// its digest so a replay takes the recorded answer.

/** A review program as the first mate writes one: find, then cap each file. */
const REVIEW = `
const found = await task("Find where a typed result is rendered.", { label: "find", schema: { type: "object" } });
return Promise.all(found.files.map((file) => task("Cap " + file, { after: ["find"] })));
`;

describe("what the host checks of a program before filing it", () => {
  it("files a script that compiles as an async body, with its bound", () => {
    expect(programRefusal({ script: REVIEW, bound: 6 })).toBeUndefined();
    expect(programRefusal({ script: REVIEW, bound: 6, args: { module: "meter" } })).toBeUndefined();
  });

  it("refuses a missing script, a bound that is not a whole number of at least 1, and a script that does not compile", () => {
    expect(programRefusal({ bound: 2 })).toContain("program.script must be");
    expect(programRefusal({ script: "  ", bound: 2 })).toContain("program.script must be");
    expect(programRefusal({ script: REVIEW })).toContain("program.bound must be");
    expect(programRefusal({ script: REVIEW, bound: 0 })).toContain("program.bound must be");
    expect(programRefusal({ script: REVIEW, bound: 2.5 })).toContain("program.bound must be");
    expect(programRefusal({ script: "return task(", bound: 2 })).toContain(
      "program.script does not compile",
    );
  });

  it("refuses a script that imports code, statically or at runtime", () => {
    expect(programRefusal({ script: 'import fs from "node:fs";', bound: 1 })).toContain(
      "does not compile",
    );
    expect(programRefusal({ script: 'const fs = await import("node:fs");', bound: 1 })).toContain(
      "imports code",
    );
  });

  it("refuses args that are not JSON", () => {
    const circular: Record<string, unknown> = {};
    circular.self = circular;
    expect(programRefusal({ script: REVIEW, bound: 1, args: circular })).toBe(
      "program.args must be JSON.",
    );
  });
});

describe("the digest that keys a call in the journal", () => {
  it("is equal for equal calls whatever the key order, and differs when any argument does", () => {
    const a = callDigest("task", ["Cap meter.ts", { label: "cap", after: ["find"] }]);
    expect(callDigest("task", ["Cap meter.ts", { after: ["find"], label: "cap" }])).toBe(a);
    // An option left undefined is the same call as one never given.
    expect(
      callDigest("task", ["Cap meter.ts", { label: "cap", after: ["find"], schema: undefined }]),
    ).toBe(a);
    expect(callDigest("task", ["Cap gauge.ts", { label: "cap", after: ["find"] }])).not.toBe(a);
    expect(callDigest("ask", ["Cap meter.ts", { label: "cap", after: ["find"] }])).not.toBe(a);
  });
});

// INF-8592 finding 3 part 3: a program takes the model the captain named for its task. Rule: a
// part whose script names a model placed at premium waits unless its program carries the
// captain's premium ask or the name reaches the same model the captain named for the task that
// started it, a slash-holding name read as the whole provider/model key and a bare one as any
// provider's model of that id.
describe("the premium check on a part's named model", () => {
  const PROVIDERS = ["anthropic", "openrouter", "github-copilot"];
  const IDS = ["claude-fable-5-2", "claude-opus-5-5", "gpt-5.5", "kimi-k3", "meta/llama-5"];
  type Name = { provider: string; id: string; keyed: boolean };
  const written = (name: Name) => (name.keyed ? `${name.provider}/${name.id}` : name.id);
  // A bare id holding a slash would read as a key, so the bare form is only generated without one.
  const bareable = (name: Name) => name.keyed || !name.id.includes("/");
  /** The rule's own sameness: equal ids, and equal providers when both names carry one. */
  const sameModel = (a: Name, b: Name) =>
    a.id === b.id && (!a.keyed || !b.keyed || a.provider === b.provider);

  it("holds for 20,000 seeded cases of names, slots, asks and the captain's model", () => {
    // mulberry32: a linear congruential step's low bits repeat, which left whole cases unreached.
    let seed = 8592;
    const next = (n: number) => {
      seed = (seed + 0x6d2b79f5) | 0;
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) % n;
    };
    const pick = <T>(items: readonly T[]) => items[next(items.length)] as T;
    const name = (): Name => ({
      provider: pick(PROVIDERS),
      id: pick(IDS),
      keyed: next(2) === 0,
    });
    for (let n = 0; n < 20_000; n += 1) {
      const part = name();
      const captain = next(4) === 0 ? undefined : name();
      if (!bareable(part) || (captain && !bareable(captain))) continue;
      const premiumIds = new Set(IDS.filter(() => next(2) === 0));
      const premiumAsk = next(4) === 0;
      // The slot record places an id at premium under every provider that serves it.
      const router = {
        namedSlots: (model: string) =>
          premiumIds.has(model.includes("/") ? model.slice(model.indexOf("/") + 1) : model)
            ? (["premium"] as const).slice()
            : [],
      };
      const model = written(part);
      const expected =
        premiumIds.has(part.id) && !premiumAsk && !(captain && sameModel(part, captain));
      expect(
        namedPremiumUnasked(
          router,
          { model, override_model_id: model },
          { shape: { kind: "research", ...(premiumAsk ? { premium_ask: true } : {}) } },
          captain ? written(captain) : undefined,
        ),
        JSON.stringify({ part, captain, premiumAsk, premium: [...premiumIds] }),
      ).toBe(expected ? model : undefined);
    }
  });
});
