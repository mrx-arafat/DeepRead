import { expect, it } from "vitest";
import { makerOf, plainModelName, shortModelName } from "../shared/modelMakers.ts";

it("should tell who makes a model from the vendor before the slash or from the name alone, and say nothing of one it does not know", () => {
  expect(makerOf("deepseek/deepseek-chat-v3-0324")).toBe("DeepSeek, China");
  expect(makerOf("claude-haiku-5-5")).toBe("Anthropic, USA");
  expect(makerOf("qwen3:30b")).toBe("Alibaba, China");
  // NVIDIA's own model, though it is built on Llama and says so in its name.
  expect(makerOf("nvidia/llama-3.1-nemotron-70b")).toBe("NVIDIA, USA");
  expect(makerOf("my-own-model")).toBeUndefined();
});

it("should give a model a name a reader can read", () => {
  expect(shortModelName("DeepSeek: DeepSeek V3 0324 (free)")).toBe("DeepSeek V3 0324");
  expect(shortModelName("Claude Haiku 5.5")).toBe("Claude Haiku 5.5");
  expect(plainModelName("nvidia/nemotron-3-super-120b-a12b:free")).toBe("Nemotron 3 Super 120B A12B");
  expect(plainModelName("claude-haiku-4-5-20251001")).toBe("Claude Haiku 4.5");
  expect(plainModelName("openai/gpt-4o-mini")).toBe("GPT-4o Mini");
  // Written with capitals by its maker, so it is left alone.
  expect(plainModelName("Qwen/Qwen3-32B")).toBe("Qwen3-32B");
});
