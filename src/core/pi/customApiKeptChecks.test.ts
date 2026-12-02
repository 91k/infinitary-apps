import { createServer } from "node:http";
import type { CustomApiInput } from "@shared/customApi";
import { expect, it } from "vitest";
import { chatFrame, customChatCall, customChatText } from "../../../tests/helpers/customApiDialect";
import { fixture, input, vault } from "./customApiAccountsFixture";

// INF-8364's plan, part 1: a custom model's saved check keeps counting across
// a Save until something it checked changes.

type Model = CustomApiInput["models"][number];
type Edit = Omit<CustomApiInput, "replaceAccountId" | "sourceDraftId">;

const KEY = "opaque-synthetic-secret";
const SAVED_MODELS: Model[] = [
  { id: "alpha", context: 65536, output: 1024 },
  { id: "beta", context: 65536, output: 1024, name: "Beta" },
  { id: "gamma", context: 65536, output: 1024 },
];

/**
 * What a model line's check sends, written from the rule: its id, sizes,
 * whether it reasons on its own, the cache setting it sends (none, unless a
 * profile unlocks one, for the OpenAI formats) and what it says it reads.
 */
function lineSent(model: Model): string {
  return JSON.stringify([
    model.id,
    model.context,
    model.output,
    model.reasoningChoice === "own",
    model.cacheRetention ?? "none",
    model.input ?? null,
  ]);
}
/**
 * What a check binds to a key and a storage consent: the credential (key,
 * no-key choice, token command, secret header values) and the storage choice.
 * Once either changes, a check made before it never counts again, even if a
 * later Save changes it back.
 */
function consentSent(edit: Edit): string {
  return JSON.stringify([
    edit.key,
    edit.noKey,
    edit.tokenCommand ?? null,
    edit.headers.filter((header) => header.secret).map((header) => [header.name, header.value]),
    edit.allowStorageDefault,
  ]);
}
/** Where every check goes and how: the address, the protocol and every visible header. */
function routeSent(edit: Edit): string {
  return JSON.stringify([
    edit.baseUrl,
    edit.protocol,
    edit.headers.map((header) => [header.name, header.secret, header.secret ? "" : header.value]),
  ]);
}
/** Everything a person typed into the connection's name and model lines. */
function typed(edit: Edit): string {
  return JSON.stringify([
    edit.label,
    edit.models.map((model) => [lineSent(model), model.name ?? null, model.cost ?? null]),
  ]);
}

/** A small seeded generator (mulberry32), so every run tries the same edits. */
function seeded(seed: number) {
  let state = seed;
  const next = () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    chance: (p: number) => next() < p,
    pick: <T>(items: readonly T[]): T => items[Math.floor(next() * items.length)] as T,
  };
}

/**
 * One edit a person could make in the form to `from`: often nothing at all,
 * otherwise a few of the changes Edit offers - a model's size, reasoning,
 * cache or pictures setting, its name or prices, adding or removing a model,
 * the connection's name, key, token command, no-key choice, header values,
 * address, protocol or storage choice.
 */
function anEdit(
  from: Edit,
  altBaseUrl: string,
  savedBaseUrl: string,
  random: ReturnType<typeof seeded>,
): Edit {
  const edit: Edit = structuredClone(from);
  if (random.chance(0.3)) return edit;
  const few = (p: number) => random.chance(p);
  edit.models = edit.models
    .filter(() => !few(0.12))
    .map((model) => {
      if (!few(0.35)) return model;
      const next = { ...model };
      switch (random.pick(["size", "output", "reasoning", "cache", "pictures", "name", "price"])) {
        case "size":
          next.context = next.context === 65536 ? 32768 : 65536;
          break;
        case "output":
          next.output = next.output === 1024 ? 2048 : 1024;
          break;
        case "reasoning":
          if (next.reasoningChoice === "own") delete next.reasoningChoice;
          else next.reasoningChoice = "own";
          break;
        case "cache":
          // None is what the OpenAI formats send without a profile, stated or not.
          if (next.cacheRetention) delete next.cacheRetention;
          else next.cacheRetention = "none";
          break;
        case "pictures": {
          const choice = random.pick([undefined, ["text"], ["text", "image"]] as const);
          if (choice) next.input = [...choice];
          else delete next.input;
          break;
        }
        case "name":
          next.name = next.name === "Renamed" ? "Named" : "Renamed";
          break;
        case "price":
          next.cost = next.cost?.input === 2 ? { input: 3 } : { input: 2 };
          break;
      }
      return next;
    });
  for (const id of ["delta", "epsilon"])
    if (!edit.models.some((model) => model.id === id) && few(0.15))
      edit.models.push({ id, context: 65536, output: 1024 });
  if (!edit.models.length) edit.models.push({ ...SAVED_MODELS[0] } as Model);
  if (few(0.1))
    edit.label = edit.label === "Renamed connection" ? "Team gateway" : "Renamed connection";
  if (few(0.15)) {
    const credential = random.pick(["key", "other key", "command", "other command", "no key"]);
    edit.key =
      credential === "key" ? KEY : credential === "other key" ? "another-synthetic-secret" : "";
    edit.noKey = credential === "no key";
    if (credential.endsWith("command"))
      edit.tokenCommand = {
        command: credential === "command" ? "printf token-one" : "printf token-two",
        refreshSeconds: 300,
      };
    else delete edit.tokenCommand;
  }
  if (few(0.1))
    edit.headers = edit.headers.map((header) =>
      header.secret
        ? { ...header, value: header.value === "secret-one" ? "secret-two" : "secret-one" }
        : header,
    );
  if (few(0.1))
    edit.headers = edit.headers.map((header) =>
      header.secret ? header : { ...header, value: header.value === "org-a" ? "org-b" : "org-a" },
    );
  if (few(0.08)) {
    edit.baseUrl = edit.baseUrl === savedBaseUrl ? altBaseUrl : savedBaseUrl;
    edit.approvedDestination = edit.baseUrl;
  }
  if (few(0.08))
    edit.protocol =
      edit.protocol === "openai-responses" ? "openai-completions" : "openai-responses";
  if (few(0.25)) edit.allowStorageDefault = !edit.allowStorageDefault;
  // Storage consent is a Responses setting; the form offers it nowhere else.
  if (edit.protocol !== "openai-responses") edit.allowStorageDefault = false;
  edit.storageApproved = edit.allowStorageDefault;
  return edit;
}

/**
 * The rule, worked out apart from the code. `saves` is the run of Saves since
 * the saved connection, each building on the one before; the last is the one
 * prepared now. A model's saved check counts exactly when the model and its
 * line stayed as checked through every Save, its key and storage choice never
 * changed on the way, and its address, protocol and headers are the ones it
 * was checked with - except that a Save changing nothing on a connection
 * whose every check counts checks every model again.
 */
function expected(saved: Edit | undefined, saves: Edit[]): Map<string, boolean> {
  const now = saves.at(-1) as Edit;
  const counts = new Map(
    now.models.map((model) => {
      const checked = saved?.models.find((entry) => entry.id === model.id);
      return [
        model.id,
        Boolean(
          saved &&
            checked &&
            routeSent(now) === routeSent(saved) &&
            saves.every((edit) => {
              const line = edit.models.find((entry) => entry.id === model.id);
              return (
                line !== undefined &&
                lineSent(line) === lineSent(checked) &&
                consentSent(edit) === consentSent(saved)
              );
            }),
        ),
      ];
    }),
  );
  const builtOn = saves.length > 1 ? saves.at(-2) : saved;
  const retry =
    builtOn !== undefined && [...counts.values()].every(Boolean) && typed(builtOn) === typed(now);
  return retry ? new Map(now.models.map((model) => [model.id, false])) : counts;
}

it("counts a model's saved check after an edit exactly when its line and the connection's checked settings are unchanged (300 Saves, about half retried from their draft, seed 8364)", async () => {
  const api = await fixture();
  const world = vault();
  const savedBaseUrl = api.baseUrl;
  const altBaseUrl = `${new URL(api.baseUrl).origin}/alternate/v1`;
  const saved: Edit = {
    ...input(savedBaseUrl, "openai-responses"),
    label: "Team gateway",
    headers: [
      { name: "X-Org-Id", value: "org-a", secret: false },
      { name: "X-Gateway-Token", value: "secret-one", secret: true },
    ],
    allowStorageDefault: true,
    storageApproved: true,
    models: SAVED_MODELS,
  };
  const first = world.vault.customPrepare(structuredClone(saved));
  for (const model of SAVED_MODELS) await world.vault.customCheck(first.draftId ?? "", model.id);
  const account = await world.vault.customSave(first.draftId ?? "", false);
  const sent = api.requests.length;
  const random = seeded(8364);
  const checkedOf = (view: { models: { id: string; checked: boolean }[] }) =>
    new Map(view.models.map((model) => [model.id, model.checked]));
  let tried = 0;
  for (let round = 0; round < 300; round++) {
    // A Save from the saved connection, then, half the time, a retry from that Save's draft.
    const edit = anEdit(saved, altBaseUrl, savedBaseUrl, random);
    const fromSaved = edit.baseUrl === savedBaseUrl ? saved : undefined;
    const view = world.vault.customPrepare({
      ...structuredClone(edit),
      replaceAccountId: account.id,
    });
    expect(checkedOf(view), JSON.stringify({ round, edit })).toEqual(expected(fromSaved, [edit]));
    tried++;
    if (!random.chance(0.5)) {
      world.vault.customCancel(view.draftId ?? "");
      continue;
    }
    const retry = anEdit(edit, altBaseUrl, savedBaseUrl, random);
    // A retry builds on its draft at that draft's address, else on the saved
    // connection at its own.
    const want =
      retry.baseUrl === edit.baseUrl
        ? expected(fromSaved, [edit, retry])
        : expected(retry.baseUrl === savedBaseUrl ? saved : undefined, [retry]);
    const again = world.vault.customPrepare({
      ...structuredClone(retry),
      replaceAccountId: account.id,
      sourceDraftId: view.draftId,
    });
    expect(checkedOf(again), JSON.stringify({ round, edit, retry })).toEqual(want);
    tried++;
    world.vault.customCancel(again.draftId ?? "");
  }
  expect(tried).toBeGreaterThan(400);
  // Preparing a Save sends nothing; only its checks reach the server.
  expect(api.requests).toHaveLength(sent);
});

it("keeps the reasoning a failed Save's check discovered when Save retries from that draft", async () => {
  const thinker = "local-thinker";
  const refused = "refused-model";
  const server = createServer((req, res) => {
    let raw = "";
    req.on("data", (chunk) => {
      raw += chunk;
    });
    req.on("end", () => {
      const body = JSON.parse(raw || "{}") as Record<string, unknown>;
      if (body.model === refused) {
        res.writeHead(400, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: { message: "This model is not offered." } }));
        return;
      }
      res.writeHead(200, { "Content-Type": "text/event-stream" });
      const token = "FIRSTMATE_CUSTOM_API_OK";
      // This model reasons only when a request sets reasoning_effort.
      const thinking =
        body.reasoning_effort !== undefined
          ? chatFrame({ reasoning_content: "I should echo the check text." })
          : "";
      res.end(
        thinking +
          (raw.includes('"role":"tool"')
            ? customChatText(token)
            : customChatCall("firstmate_echo", JSON.stringify({ text: token }))),
      );
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Missing server address");
  try {
    const world = vault();
    const baseUrl = `http://127.0.0.1:${address.port}/v1`;
    const models: Model[] = [
      { id: thinker, context: 32768, output: 4096, input: ["text"], reasoningChoice: "find" },
      { id: refused, context: 32768, output: 4096, input: ["text"] },
    ];
    const draft = world.vault.customPrepare({ ...input(baseUrl), noKey: true, key: "", models });
    const found = await world.vault.customCheck(draft.draftId ?? "", thinker);
    const discovered = found.models.find((model) => model.id === thinker);
    expect(discovered).toMatchObject({ checked: true, statedReasoning: { discovered: "effort" } });
    const failed = await world.vault.customCheck(draft.draftId ?? "", refused);
    expect(failed.models.find((model) => model.id === refused)?.checked).toBe(false);
    // The form sends the line back as the check left it, without the refused one.
    const retried = world.vault.customPrepare({
      ...input(baseUrl),
      noKey: true,
      key: "",
      sourceDraftId: draft.draftId,
      models: [{ ...(models[0] as Model), statedReasoning: discovered?.statedReasoning }],
    });
    expect(retried.models).toMatchObject([
      { id: thinker, checked: true, statedReasoning: { discovered: "effort" } },
    ]);
    world.vault.customCancel(retried.draftId ?? "");
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
