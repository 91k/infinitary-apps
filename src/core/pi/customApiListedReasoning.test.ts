// Intent: the outside report that reasoning levels a custom server's model list
// names are lost on import, and the approved plan for it (INF-9029, part 1): a
// listed model offers exactly the listed levels Save's check accepts, xhigh and
// max included; a refused level is dropped and named; every other line keeps
// its saved reasoning.
import { getSupportedThinkingLevels } from "@earendil-works/pi-ai";
import {
  CUSTOM_LISTED_LEVELS,
  type CustomListedLevel,
  type CustomStatedReasoning,
} from "@shared/customApi";
import { describe, expect, it } from "vitest";
import {
  chatFrame,
  customChatCall,
  customChatText,
  customResponsesCall,
  customResponsesText,
} from "../../../tests/helpers/customApiDialect";
import {
  type CustomConnectionCandidate,
  checkCustomApiModel,
  customModelProofMatches,
  listCustomApiModels,
} from "./customApiCheck";
import { customPiModel, customStatedCapabilities } from "./customApiModels";
import { CustomApiError } from "./customApiPolicy";
import type { CustomApiTransport } from "./customApiTransport";

const token = "FIRSTMATE_CUSTOM_API_OK";

function listing(data: unknown[]): CustomApiTransport {
  return {
    async request() {
      return new Response(JSON.stringify({ object: "list", data }), {
        headers: { "Content-Type": "application/json" },
      });
    },
    assertSafeOutput() {},
    close() {},
  };
}

describe("listing reads the reasoning levels a model list names", () => {
  it("reads the five shapes servers publish, in Pi's order, and nothing else", async () => {
    // Trimmed from real entries: OpenRouter's /api/v1/models, OpenCode Zen's and
    // Go's /models (read Dec 4), the Anthropic Models API reference, GitHub
    // Copilot's described shape and the reported server's flat field.
    const listed = await listCustomApiModels(
      listing([
        {
          id: "qwen/qwen4-35b-a3b",
          context_length: 1048576,
          reasoning: {
            mandatory: false,
            default_enabled: true,
            supported_efforts: ["xhigh", "high", "low", "none"],
            default_effort: "high",
          },
        },
        {
          id: "deepseek-v4.1-flash-free",
          capabilities: {
            reasoning: { supported: true, toggle: true, effort: ["low", "high", "max"] },
          },
          limit: { context: 200000, output: 32000 },
        },
        {
          id: "claude-opus-5-5",
          type: "model",
          max_input_tokens: 1000000,
          max_tokens: 128000,
          capabilities: {
            effort: {
              supported: true,
              low: { supported: true },
              medium: { supported: true },
              high: { supported: true },
              max: { supported: true },
              xhigh: { supported: false },
            },
          },
        },
        {
          id: "gpt-6-copilot",
          capabilities: { supports: { reasoning_effort: ["low", "medium", "high"] } },
        },
        { id: "lab-reasoner-1", reasoning: true, reasoning_levels: ["medium", "xhigh"] },
        // Nothing a level: off and none, an unknown name, an empty or null list.
        { id: "switch-only", reasoning: { supported_efforts: ["none", "off", "turbo"] } },
        { id: "empty", capabilities: { reasoning: { supported: true, effort: [] } } },
        { id: "null", reasoning_levels: null },
        { id: "repeated", reasoning_levels: ["minimal", "high", "high", "minimal"] },
      ]),
    );
    expect(listed).toEqual([
      { id: "qwen/qwen4-35b-a3b", context: 1048576, reasoningLevels: ["low", "high", "xhigh"] },
      {
        id: "deepseek-v4.1-flash-free",
        context: 200000,
        output: 32000,
        reasoningLevels: ["low", "high", "max"],
      },
      {
        id: "claude-opus-5-5",
        context: 1000000,
        output: 128000,
        reasoningLevels: ["low", "medium", "high", "max"],
      },
      { id: "gpt-6-copilot", reasoningLevels: ["low", "medium", "high"] },
      { id: "lab-reasoner-1", reasoningLevels: ["medium", "xhigh"] },
      { id: "switch-only" },
      { id: "empty" },
      { id: "null" },
      { id: "repeated", reasoningLevels: ["minimal", "high"] },
    ]);
  });
});

const base = {
  model: "listed-model",
  baseUrl: "http://127.0.0.1:11434/v1",
  mode: "local",
  credential: { kind: "local-no-key" },
  credentialRevision: "test-revision",
  limits: { context: 32_768, output: 4_096 },
  storage: { kind: "no-store" },
  textOnly: true,
  findReasoning: true,
} as const;

type Protocol = "openai-responses" | "openai-completions";

/**
 * A server that reasons whenever a request names an effort, as the issue's
 * second case does, and refuses with a 400 each effort in `refused`, as the
 * real transport reports it.
 */
function server(protocol: Protocol, refused: ReadonlySet<string> = new Set()) {
  const efforts: (string | undefined)[] = [];
  const makeTransport = (): CustomApiTransport => ({
    async request(_operation, raw) {
      const body = JSON.parse(raw ?? "{}");
      const effort: string | undefined =
        protocol === "openai-responses" ? body.reasoning?.effort : body.reasoning_effort;
      efforts.push(effort);
      if (effort && refused.has(effort)) throw new CustomApiError("server", 400);
      const thinks = effort !== undefined && effort !== "none";
      const transcript = JSON.stringify(body);
      const result =
        transcript.includes('"role":"tool"') ||
        transcript.includes('"type":"function_call_output"');
      let stream: string;
      if (protocol === "openai-completions") {
        stream =
          (thinks ? chatFrame({ reasoning_content: "I should echo the check text." }) : "") +
          (result
            ? customChatText(token)
            : customChatCall("firstmate_echo", JSON.stringify({ text: token })));
      } else {
        stream = (
          result
            ? customResponsesText(token)
            : customResponsesCall("firstmate_echo", JSON.stringify({ text: token }))
        )
          .split("\n\n")
          .map((frame) => {
            if (!thinks || !frame.startsWith("data: ")) return frame;
            const event = JSON.parse(frame.slice(6));
            if (event.type !== "response.completed") return frame;
            event.response.usage = {
              input_tokens: 40,
              output_tokens: 30,
              output_tokens_details: { reasoning_tokens: 12 },
            };
            return `data: ${JSON.stringify(event)}`;
          })
          .join("\n\n");
      }
      return new Response(stream, { headers: { "Content-Type": "text/event-stream" } });
    },
    assertSafeOutput() {},
    close() {},
  });
  return { efforts, makeTransport };
}

/** The levels the saved model offers: Pi's own rule over the kept reasoning. */
function offered(protocol: Protocol, stated: CustomStatedReasoning | undefined) {
  if (!stated) return [];
  const capabilities = customStatedCapabilities(protocol, stated);
  const model = customPiModel({ protocol, model: base.model, limits: base.limits, capabilities });
  return getSupportedThinkingLevels(model).filter((level) => level !== "off");
}

describe("Find tries the levels the list names", () => {
  it("probes High, sends each listed level by name and keeps xhigh and max", async () => {
    const { efforts, makeTransport } = server("openai-responses");
    const candidate: CustomConnectionCandidate = {
      ...base,
      protocol: "openai-responses",
      listedLevels: ["low", "medium", "high", "xhigh", "max"],
    };
    const proof = await checkCustomApiModel(candidate, undefined, makeTransport);
    // Baseline, the way's probe at High, then two requests per listed level.
    expect(efforts).toEqual([
      undefined,
      "high",
      "low",
      "low",
      "medium",
      "medium",
      "high",
      "high",
      "xhigh",
      "xhigh",
      "max",
      "max",
    ]);
    expect(proof.discoveredReasoning?.thinkingLevelMap).toEqual({
      off: "none",
      minimal: null,
      low: "low",
      medium: "medium",
      high: "high",
      xhigh: "xhigh",
      max: "max",
    });
    expect(offered("openai-responses", proof.discoveredReasoning)).toEqual([
      "low",
      "medium",
      "high",
      "xhigh",
      "max",
    ]);
  });

  it("probes the highest listed level when High is not listed", async () => {
    const { efforts, makeTransport } = server("openai-completions");
    const proof = await checkCustomApiModel(
      { ...base, protocol: "openai-completions", listedLevels: ["low", "max"] },
      undefined,
      makeTransport,
    );
    expect(efforts).toEqual([undefined, "max", "low", "low", "max", "max"]);
    expect(offered("openai-completions", proof.discoveredReasoning)).toEqual(["low", "max"]);
  });

  it("offers the accepted levels and names the refused one, bound to the proof", async () => {
    const { makeTransport } = server("openai-responses", new Set(["max"]));
    const candidate: CustomConnectionCandidate = {
      ...base,
      protocol: "openai-responses",
      listedLevels: ["low", "medium", "high", "xhigh", "max"],
    };
    const proof = await checkCustomApiModel(candidate, undefined, makeTransport);
    const stated = proof.discoveredReasoning;
    expect(stated?.refused).toEqual(["max"]);
    expect(offered("openai-responses", stated)).toEqual(["low", "medium", "high", "xhigh"]);
    if (!stated) throw new Error("Expected kept reasoning");
    expect(
      customModelProofMatches(
        { ...candidate, capabilities: customStatedCapabilities("openai-responses", stated) },
        proof,
      ),
    ).toBe(true);
  });

  it("falls back to Model's own when the server refuses every listed level after the probe", async () => {
    let probed = false;
    const { makeTransport } = server("openai-responses");
    const refusing = (): CustomApiTransport => {
      const inner = makeTransport();
      return {
        ...inner,
        async request(operation, raw, signal) {
          const effort = JSON.parse(raw ?? "{}").reasoning?.effort;
          if (effort && probed) throw new CustomApiError("server", 400);
          if (effort) probed = true;
          return inner.request(operation, raw, signal);
        },
      };
    };
    const proof = await checkCustomApiModel(
      { ...base, protocol: "openai-responses", listedLevels: ["medium", "high"] },
      undefined,
      refusing,
    );
    expect(proof.discoveredReasoning).toBeUndefined();
  });
});

/** Every subset of the listed levels, as a bit mask over CUSTOM_LISTED_LEVELS. */
function subset(mask: number): CustomListedLevel[] {
  return CUSTOM_LISTED_LEVELS.filter((_, index) => mask & (1 << index));
}

// Formal verification, bounded check: every non-empty listed set of the six
// levels and every refused subset of it (3^6 - 1 cases a protocol), on the real
// check and Pi's own rule for offered levels.
// Rule 1: a model whose list names levels, found on a way that carries a level
// (effort, Responses or Messages), never offers a level outside the list. A
// switch way only turns reasoning on or off and keeps Low, Medium and High, so
// this rule does not cover it; the stand-in server honors the effort field, so
// Chat finds its effort way here.
// Rule 2: a level Save's check did not accept is never offered.
describe.each(["openai-responses", "openai-completions"] as const)(
  "%s: listed and refused levels, every case",
  (protocol) => {
    it("offers exactly the listed levels the check accepted, or none", async () => {
      for (let listedMask = 1; listedMask < 1 << CUSTOM_LISTED_LEVELS.length; listedMask++) {
        const listed = subset(listedMask);
        for (let refusedMask = listedMask; ; refusedMask = (refusedMask - 1) & listedMask) {
          const refused = subset(refusedMask);
          const { makeTransport } = server(protocol, new Set(refused));
          const proof = await checkCustomApiModel(
            { ...base, protocol, listedLevels: listed },
            undefined,
            makeTransport,
          );
          const levels = offered(protocol, proof.discoveredReasoning);
          const accepted = listed.filter((level) => !refused.includes(level));
          // Worked out from the plan: the probe sends High when listed, else the
          // highest listed level; a refused probe or no accepted level keeps none.
          const probe = listed.includes("high") ? "high" : listed.at(-1);
          const expected = probe && refused.includes(probe) ? [] : accepted;
          const label = `listed ${listed.join(",")} refused ${refused.join(",") || "none"}`;
          expect(levels, label).toEqual(expected);
          expect(
            levels.every((level) => listed.includes(level as CustomListedLevel)),
            label,
          ).toBe(true);
          expect(
            levels.some((level) => refused.includes(level as CustomListedLevel)),
            label,
          ).toBe(false);
          if (refusedMask === 0) break;
        }
      }
    }, 120_000);
  },
);
