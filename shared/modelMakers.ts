// Who makes a model, told from the name a service gives it. A reader who puts one question to two models wants to know
// whose they are: a model may lean one way on a subject that is close to its makers.
// OpenRouter puts the maker before a slash ("deepseek/deepseek-chat"); other services give the bare name.

const MAKERS: readonly [vendor: RegExp, name: RegExp, maker: string][] = [
  [/^anthropic$/, /^claude/, "Anthropic, USA"],
  [/^openai$/, /^(gpt|chatgpt|o[134](-|$))/, "OpenAI, USA"],
  [/^google$/, /^(gemini|gemma)/, "Google, USA"],
  [/^(meta|meta-llama)$/, /^(meta-)?llama/, "Meta, USA"],
  [/^(x-ai|xai)$/, /^grok/, "xAI, USA"],
  [/^nvidia$/, /^nemotron/, "NVIDIA, USA"],
  [/^microsoft$/, /^phi/, "Microsoft, USA"],
  [/^amazon$/, /^nova-/, "Amazon, USA"],
  [/^deepseek(-ai)?$/, /^deepseek/, "DeepSeek, China"],
  [/^(qwen|alibaba)$/, /^qw(en|q)/, "Alibaba, China"],
  [/^moonshotai$/, /^(kimi|moonshot)/, "Moonshot AI, China"],
  [/^(z-ai|zai-org|thudm)$/, /^(chat)?glm/, "Z.ai, China"],
  [/^minimax$/, /^minimax/, "MiniMax, China"],
  [/^baidu$/, /^ernie/, "Baidu, China"],
  [/^tencent$/, /^hunyuan/, "Tencent, China"],
  [/^bytedance(-seed)?$/, /^doubao/, "ByteDance, China"],
  [/^mistralai$/, /^(mistral|ministral|mixtral|magistral|codestral)/, "Mistral, France"],
  [/^cohere$/, /^command/, "Cohere, Canada"],
];

/** The maker and country of a model, such as "DeepSeek, China", or undefined where DeepRead does not know. */
export function makerOf(modelId: string): string | undefined {
  const parts = modelId.toLowerCase().split("/");
  const name = parts.at(-1) ?? "";
  // The vendor is the word right before the name: a service may put its own folders in front ("accounts/x/models/qwen3").
  const vendor = parts.length > 1 ? parts.at(-2) : undefined;
  return (MAKERS.find(([known]) => vendor !== undefined && known.test(vendor)) ?? MAKERS.find(([, known]) => known.test(name)))?.[2];
}

// How makers write the words of their models' names, where a capital first letter is not enough.
const WRITTEN: Record<string, string> = { gpt: "GPT", oss: "OSS", glm: "GLM", qwq: "QwQ", deepseek: "DeepSeek", chatgpt: "ChatGPT", ai: "AI" };

/** A word of a model's id as a name has it: "claude" is "Claude", "70b" is "70B", "v3" is "V3", "4o" stays. */
function asWritten(word: string): string {
  if (WRITTEN[word]) return WRITTEN[word];
  return /^[a-z]?\d+(\.\d+)?[bk]$|^[vrka]\d/.test(word) ? word.toUpperCase() : word.charAt(0).toUpperCase() + word.slice(1);
}

/**
 * A readable name for a model a service lists without one, from its id: "anthropic/claude-haiku-4-5-20251001" is
 * "Claude Haiku 4.5". Without its maker, a ":free" at its end, or the day it was made. An id that leaves nothing to
 * read ("vendor/", "vendor/:free") is its own name: an answer is kept under its model's name, so there is always one.
 */
export function plainModelName(modelId: string): string {
  const id = (modelId.split("/").at(-1) ?? modelId).replace(/:free$/, "").replace(/-20\d{6}$/, "");
  // An id with capitals or spaces in it is written the way its maker wants it.
  if (/[A-Z\s]/.test(id)) return id.trim() || modelId;
  const name = id
    .replace(/(^|-)(\d)-(\d)(?=-|$)/g, "$1$2.$3")
    .split(/[-_]/)
    .filter(Boolean)
    .map(asWritten)
    .join(" ")
    .replace(/^GPT /, "GPT-");
  return name || modelId;
}

/** The name a service lists a model under, without its maker in front ("DeepSeek: DeepSeek V3" is "DeepSeek V3"). */
export function shortModelName(listed: string): string {
  return listed.replace(/^[^:]{1,40}:\s+(?=\S)/, "").replace(/\s*\(free\)$/i, "").trim() || listed;
}
