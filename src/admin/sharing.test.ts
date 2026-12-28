import { describe, expect, it } from "vitest";
import { reachedModels } from "../../shared/apiReach.ts";
import type { ApiServiceView } from "../../shared/types.ts";
import { getsText } from "./sharing.ts";

const service = (id: string, models: [string, boolean][]): ApiServiceView => ({
  id,
  name: id,
  baseUrl: "https://api.example.com/v1",
  keySet: true,
  keySource: "admin",
  keyHint: "1234",
  canAnswer: true,
  models: models.map(([name, offered]) => ({ id: name.toLowerCase(), name, offered })),
});
const view = { services: [service("main", [["Haiku", true]]), service("work", [["Qwen", true], ["Llama", true], ["GPT", false]])], usual: "main:haiku" };

const gets = (services: string[], more: Partial<Parameters<typeof getsText>[1]> = {}) =>
  getsText(view, { ai: services.length > 0 ? ["openrouter"] : [], aiServices: services, aiChoice: null, aiTranslation: false, ...more }, ["claude", "openrouter"]);

describe("getsText", () => {
  it("should say what answers a reader and what else they may pick, from their services alone", () => {
    expect(gets(["main", "work"])).toBe("Haiku answers. In Ask: also Qwen and Llama.");
    expect(gets(["work"])).toBe("Qwen answers. In Ask: also Llama.");
    expect(gets(["main"])).toBe("Haiku answers.");
    expect(gets([])).toBe("No AI yet.");
    expect(gets([], { aiTranslation: true })).toBe("Chapter translation only.");
    expect(gets(["work:gpt"])).toBe("GPT answers.");
  });

  it("should say that Claude Code answers first, unless the reader picked the API model or it does not work here", () => {
    expect(gets(["main"], { ai: ["claude", "openrouter"] })).toBe("Claude Code answers. In Ask: also Haiku.");
    expect(gets(["main"], { ai: ["claude", "openrouter"], aiChoice: "openrouter" })).toBe("Haiku answers.");
    expect(gets(["main"], { ai: ["codex", "openrouter"] })).toBe("Haiku answers.");
    expect(gets([], { ai: ["claude"] })).toBe("Claude Code answers.");
  });

  it("should say when a reader gets nothing", () => {
    expect(gets([])).toBe("No AI yet.");
    expect(gets(["gone"])).toBe("What they have cannot answer right now.");
    expect(gets([], { ai: ["codex"] })).toBe("What they have cannot answer right now.");
  });
});

const model = (id: string, offered = true) => ({ id, name: id.toUpperCase(), offered });
const SERVICES = [
  { id: "main", canAnswer: true, models: [model("haiku"), model("opus", false)] },
  { id: "work", canAnswer: true, models: [model("gpt", false), model("qwen"), model("llama")] },
  { id: "locked", canAnswer: false, models: [model("secret")] },
];
const got = (usual: string | null, reach: "all" | string[]) => {
  const { usual: first, models } = reachedModels(SERVICES, usual, reach);
  return [first?.id ?? null, models.map((one) => one.id)];
};

describe("reachedModels", () => {
  it("should give a reader only the models on offer in the services shared with them", () => {
    expect(got("main:haiku", ["main"])).toEqual(["main:haiku", ["main:haiku"]]);
    expect(got("main:haiku", ["main", "work"])).toEqual(["main:haiku", ["main:haiku", "work:qwen", "work:llama"]]);
    expect(got("main:haiku", [])).toEqual([null, []]);
  });

  it("should answer with the first model on offer when the usual one is not shared", () => {
    expect(got("main:haiku", ["work"])).toEqual(["work:qwen", ["work:qwen", "work:llama"]]);
  });

  it("should give the models chosen for a reader alone, on offer or not, and the usual one only when it is among them", () => {
    expect(got("work:qwen", ["work:gpt"])).toEqual(["work:gpt", ["work:gpt"]]);
    expect(got("work:llama", ["work:gpt", "work:llama"])).toEqual(["work:llama", ["work:gpt", "work:llama"]]);
    expect(got("main:haiku", ["main", "work:gpt"])).toEqual(["main:haiku", ["main:haiku", "work:gpt"]]);
    // A chosen model that was taken away does not open the rest of its service.
    expect(got("main:haiku", ["work:removed", "locked:secret"])).toEqual([null, []]);
  });

  it("should give nothing from a service that lacks its key or is gone", () => {
    expect(got("main:haiku", ["locked", "removed"])).toEqual([null, []]);
  });

  it("should give the admin every service, answered by the usual model or by none", () => {
    expect(got("main:opus", "all")).toEqual(["main:opus", ["main:haiku", "main:opus", "work:qwen", "work:llama"]]);
    expect(got("locked:secret", "all")).toEqual([null, []]);
  });
});
