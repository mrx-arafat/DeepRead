import { createCanvas, loadImage } from "@napi-rs/canvas";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ReviewPageInput } from "./types.ts";
import { reviewPage, ReviewProblem, type VisionConfig } from "./provider.ts";

type Call = { url: string; init: RequestInit };

const okReply = JSON.stringify({ verdict: "ok", ops: [] });
const openAIResponse = (text: string, status = 200) => new Response(JSON.stringify({ choices: [{ message: { content: text } }] }), { status, headers: { "Content-Type": "application/json" } });
const anthropicResponse = (text: string, status = 200) => new Response(JSON.stringify({ content: [{ type: "text", text }] }), { status, headers: { "Content-Type": "application/json" } });
const failure = (status: number, message: string) => new Response(JSON.stringify({ error: { message } }), { status, headers: { "Content-Type": "application/json" } });
const png = async (width: number, height: number) => Buffer.from(await createCanvas(width, height).encode("png"));
const config = (kind: VisionConfig["kind"] = "openai", extra: Partial<VisionConfig> = {}): VisionConfig => ({
  baseUrl: kind === "openai" ? "https://vision.test/v1" : "https://api.anthropic.com",
  apiKey: "vision-secret",
  model: "page-reader",
  kind,
  maxImages: 4,
  timeoutMs: 1_000,
  ...extra,
});
const bodyOf = (call: Call) => JSON.parse(String(call.init.body)) as Record<string, unknown>;

describe("reviewPage", () => {
  let calls: Call[];
  let respond: (call: Call) => Response | Promise<Response>;
  let input: ReviewPageInput;

  beforeEach(async () => {
    calls = [];
    respond = () => openAIResponse(okReply);
    input = {
      page: 7,
      pageImage: await png(40, 20),
      crops: [{ blockId: "b1", image: await png(20, 20) }, { blockId: "b2", image: await png(10, 10) }],
      blocks: [{ id: "b1", type: "paragraph", text: "Visible source text", page: 7 }],
      diagnostics: {
        version: 1,
        pages: [{ page: 7, source: "ocr", flags: ["low-confidence"] }],
        blocks: { b1: { boxes: [], flags: ["low-confidence"], minConfidence: 0.4 } },
      },
    };
    vi.stubGlobal("fetch", (async (url: string | URL | Request, init?: RequestInit) => {
      const call = { url: String(url), init: init ?? {} };
      calls.push(call);
      return respond(call);
    }) as typeof fetch);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("sends an OpenAI-compatible schema request with base64 image parts and strips thinking and fences", async () => {
    const reply = { verdict: "fixed", ops: [{ op: "fix_text", block: "b1", text: "Visible source text." }] };
    respond = () => openAIResponse(`<think>Draft: {"verdict":"ok","ops":[]}</think>\n\`\`\`json\n${JSON.stringify(reply)}\n\`\`\``);

    await expect(reviewPage(input, config())).resolves.toEqual(reply);
    expect(calls).toHaveLength(1);
    const call = calls[0]!;
    expect(call.url).toBe("https://vision.test/v1/chat/completions");
    expect(new Headers(call.init.headers).get("authorization")).toBe("Bearer vision-secret");
    const body = bodyOf(call);
    expect(body).toMatchObject({ model: "page-reader", response_format: { type: "json_schema", json_schema: { name: "deepread_page_review" } } });
    const messages = body.messages as Array<{ role: string; content: unknown }>;
    expect(messages[0]).toMatchObject({ role: "system" });
    expect(messages[0]?.content).toEqual(expect.stringMatching(/never invent/i));
    const content = messages[1]?.content as Array<Record<string, unknown>>;
    const images = content.filter((part) => part.type === "image_url");
    expect(images).toHaveLength(3);
    for (const part of images) expect(part.image_url).toMatchObject({ url: expect.stringMatching(/^data:image\/jpeg;base64,/) });
    const text = content.filter((part) => part.type === "text").map((part) => part.text).join("\n");
    expect(text).toContain("Visible source text");
    expect(text).toContain("low-confidence");
    expect(text).toContain("Page 7");
  });

  it("caps the image count and downsizes the long side without upscaling crops", async () => {
    input.pageImage = await png(2_000, 1_000);
    input.crops[0]!.image = await png(100, 50);
    await reviewPage(input, config("openai", { maxImages: 2 }));
    const body = bodyOf(calls[0]!);
    const content = (body.messages as Array<{ content: Array<Record<string, unknown>> }>)[1]!.content;
    const images = content.filter((part) => part.type === "image_url");
    expect(images).toHaveLength(2);
    const firstUrl = (images[0]!.image_url as { url: string }).url;
    const decoded = await loadImage(Buffer.from(firstUrl.split(",")[1]!, "base64"));
    expect(decoded.width).toBe(1_600);
    expect(decoded.height).toBe(800);
    const secondUrl = (images[1]!.image_url as { url: string }).url;
    const crop = await loadImage(Buffer.from(secondUrl.split(",")[1]!, "base64"));
    expect(crop.width).toBe(100);
    expect(crop.height).toBe(50);
    const allText = content.filter((part) => part.type === "text").map((part) => part.text).join("\n");
    expect(allText).toContain("Crop for block b1");
    expect(allText).not.toContain("Crop for block b2");
  });

  it("sends Anthropic native base64 image blocks", async () => {
    respond = () => anthropicResponse(okReply);
    await expect(reviewPage(input, config("anthropic"))).resolves.toEqual({ verdict: "ok", ops: [] });
    const call = calls[0]!;
    expect(call.url).toBe("https://api.anthropic.com/v1/messages");
    const headers = new Headers(call.init.headers);
    expect(headers.get("x-api-key")).toBe("vision-secret");
    expect(headers.has("authorization")).toBe(false);
    expect(headers.get("anthropic-version")).toBe("2023-06-01");
    const body = bodyOf(call);
    expect(body).toMatchObject({ model: "page-reader", output_config: { format: { type: "json_schema", schema: {
      properties: { ops: { items: { anyOf: expect.any(Array) } } },
    } } } });
    const content = (body.messages as Array<{ content: Array<Record<string, unknown>> }>)[0]!.content;
    const images = content.filter((part) => part.type === "image");
    expect(images).toHaveLength(3);
    for (const part of images) expect(part.source).toMatchObject({ type: "base64", media_type: "image/jpeg", data: expect.any(String) });
    expect(content.some((part) => part.type === "image_url")).toBe(false);
  });

  it("asks for an object through a native Anthropic tool when the model lacks structured output", async () => {
    const reply = { verdict: "fixed", ops: [{ op: "set_heading", block: "b1", level: 2 }] };
    const outcomes = [
      failure(400, "output_config.format is not supported by this model"),
      Response.json({ content: [{ type: "tool_use", name: "submit_review", input: reply }] }),
    ];
    respond = () => outcomes.shift()!;
    await expect(reviewPage(input, config("anthropic"))).resolves.toEqual(reply);
    expect(bodyOf(calls[1]!)).toMatchObject({
      tool_choice: { type: "tool", name: "submit_review" }, tools: [{ name: "submit_review", input_schema: { type: "object" } }],
    });
  });

  it("can use a messages endpoint that accepts only a prompt", async () => {
    const outcomes = [failure(400, "Unknown field: output_config"), failure(400, "tool_choice: Extra inputs are not permitted"), anthropicResponse(okReply)];
    respond = () => outcomes.shift()!;
    await expect(reviewPage(input, config("anthropic"))).resolves.toEqual({ verdict: "ok", ops: [] });
    const body = bodyOf(calls[2]!);
    expect(body.tools).toBeUndefined();
    expect(body.output_config).toBeUndefined();
    expect(body.system).toEqual(expect.stringContaining('"verdict"'));
  });

  it("sends diagnostics for this page and its supplied blocks and omits stored image sources", async () => {
    input.diagnostics!.pages.push({ page: 8, source: "blank", flags: ["other-page"] });
    input.diagnostics!.blocks.b2 = { boxes: [], flags: ["other-block"] };
    input.diagnostics!.blocks.b1!.boxes.push({ page: 8, x0: 0.123456, y0: 0, x1: 1, y1: 1 });
    input.blocks.push({ id: "fig", type: "image", page: 7, text: "", image: { src: "data:image/png;base64,fullOriginalAsset", width: 8, height: 9, alt: "the printed illustration" } });
    await reviewPage(input, config("openai", { apiKey: null }));
    const body = String(calls[0]!.init.body);
    expect(body).toContain("low-confidence");
    expect(body).toContain("the printed illustration");
    expect(body).not.toMatch(/other-page|other-block|fullOriginalAsset|0\.123456/);
    expect(new Headers(calls[0]!.init.headers).has("authorization")).toBe(false);
  });

  it("requires room for at least the page image", async () => {
    await expect(reviewPage(input, config("openai", { maxImages: 0 }))).rejects.toThrow(/image/i);
    expect(calls).toHaveLength(0);
  });

  it("falls back from JSON schema to JSON object and then prompt only on compatible failures", async () => {
    const outcomes = [failure(400, "response_format is unsupported"), failure(422, "json_object is unsupported"), openAIResponse(okReply)];
    respond = () => outcomes.shift()!;
    await expect(reviewPage(input, config())).resolves.toEqual({ verdict: "ok", ops: [] });
    expect(calls).toHaveLength(3);
    const modes = calls.map((call) => bodyOf(call).response_format);
    expect(modes[0]).toMatchObject({ type: "json_schema" });
    expect(modes[1]).toEqual({ type: "json_object" });
    expect(modes[2]).toBeUndefined();
    expect((bodyOf(calls[2]!).messages as Array<{ content: string }>)[0]?.content).toContain('"verdict"');
  });

  it("asks with max_completion_tokens, and more of them, once a service refuses max_tokens by name", async () => {
    const outcomes = [
      failure(400, "Unsupported parameter: 'max_tokens' is not supported with this model. Use 'max_completion_tokens' instead."),
      failure(400, "response_format is unsupported"),
      openAIResponse("not JSON"),
      openAIResponse(okReply),
    ];
    respond = () => outcomes.shift()!;
    await expect(reviewPage(input, config())).resolves.toEqual({ verdict: "ok", ops: [] });
    const sent = calls.map(bodyOf);
    expect(sent.map((body) => body.max_tokens)).toEqual([4_096, undefined, undefined, undefined]);
    for (const body of sent.slice(1)) expect(body.max_completion_tokens).toBeGreaterThan(4_096);
    // The refused name did not cost the reply its strict format.
    expect(sent[1]!.response_format).toMatchObject({ type: "json_schema" });

    // A limit that is only too high is not that.
    calls = [];
    respond = () => failure(400, "'max_tokens' or 'max_completion_tokens' is too large: 4096. The model's context is 2048 tokens.");
    await expect(reviewPage(input, config())).rejects.toThrow(/too large/);
    expect(calls).toHaveLength(1);
  });

  it("gives the admin a reason in plain words, and never the key", async () => {
    const web = new Response("<html><title>502 Bad Gateway</title></html>", { status: 502 });
    const inside = Response.json({ error: { message: "Provider returned error", code: 429 } });
    const outcomes: Array<[Response | Error, string | RegExp]> = [
      [failure(401, "Wrong key vision-secret"), "The service refused the key."],
      [failure(404, "No endpoints found that support image input"), "This model cannot see pictures. Choose one that can."],
      [failure(400, "Invalid content type. image_url is only supported by certain models."), "This model cannot see pictures. Choose one that can."],
      [failure(404, "model not found"), "The service does not know this model."],
      [failure(429, "slow down"), /too busy/],
      [inside, /too busy/],
      [new TypeError("fetch failed"), "The service could not be reached at its address."],
      [failure(500, `Broke on vision-secret and sk-proj-abcdef123456 ${"x".repeat(900)}`), /^The service answered: Broke on \[key\] and \[key\] x{100,300}$/],
      [web, "The service answered with an error (HTTP 502)."],
    ];
    for (const [outcome, reason] of outcomes) {
      respond = () => {
        if (outcome instanceof Error) throw outcome;
        return outcome;
      };
      const error = await reviewPage(input, config()).catch((problem: unknown) => problem);
      expect(error).toBeInstanceOf(ReviewProblem);
      expect((error as ReviewProblem).reason).toEqual(typeof reason === "string" ? reason : expect.stringMatching(reason));
    }
  });

  it("uses the structured error parameter when a proxy omits its name from the error message", async () => {
    const unsupported = Response.json({ error: { message: "Unsupported parameter", param: "response_format", code: "unsupported_parameter" } }, { status: 400 });
    const outcomes = [unsupported, openAIResponse(okReply)];
    respond = () => outcomes.shift()!;
    await expect(reviewPage(input, config())).resolves.toEqual({ verdict: "ok", ops: [] });
    expect(bodyOf(calls[1]!).response_format).toEqual({ type: "json_object" });
  });

  it("takes the first JSON object from surrounding prose and preserves braces in strings", async () => {
    const reply = { verdict: "needs_human", ops: [{ op: "flag", block: "b1", reason: "Check {this} marker" }] };
    respond = () => openAIResponse(`The result is ${JSON.stringify(reply)} followed by prose.`);
    await expect(reviewPage(input, config())).resolves.toEqual(reply);
  });

  it("preserves think tags and code fences inside JSON string values", async () => {
    const reply = { verdict: "fixed", ops: [{ op: "fix_text", block: "b1", text: "Keep ```json and <think>literal</think> text" }] };
    respond = () => openAIResponse(JSON.stringify(reply));
    await expect(reviewPage(input, config())).resolves.toEqual(reply);
  });

  it.each(["this is not JSON", "", '{bad outer object {"verdict":"ok","ops":[]}}'])("repairs invalid JSON once with the original page for reference (%j)", async (answer) => {
    const outcomes = [openAIResponse(answer), openAIResponse(okReply)];
    respond = () => outcomes.shift()!;
    await expect(reviewPage(input, config())).resolves.toEqual({ verdict: "ok", ops: [] });
    expect(calls).toHaveLength(2);
    const repairBody = bodyOf(calls[1]!);
    expect(repairBody.response_format).toEqual(bodyOf(calls[0]!).response_format);
    expect(JSON.stringify(repairBody.messages)).toContain("Visible source text");
    expect(JSON.stringify(repairBody.messages)).toContain("data:image/jpeg;base64,");
    expect(JSON.stringify(repairBody.messages)).toContain("Repair");
  });

  it("repairs arrays supplied in place of verdict and role strings", async () => {
    const malformed = JSON.stringify({ verdict: ["ok"], ops: [{ op: "set_role", block: "b1", role: ["content"] }] });
    const outcomes = [openAIResponse(malformed), openAIResponse(okReply)];
    respond = () => outcomes.shift()!;
    await expect(reviewPage(input, config())).resolves.toEqual({ verdict: "ok", ops: [] });
    expect(calls).toHaveLength(2);
  });

  it("repairs a JSON value that does not match the reply shape", async () => {
    const outcomes = [openAIResponse('{"verdict":"ok","ops":"none"}'), openAIResponse(okReply)];
    respond = () => outcomes.shift()!;
    await expect(reviewPage(input, config())).resolves.toEqual({ verdict: "ok", ops: [] });
    expect(calls).toHaveLength(2);
  });

  it("stops after one failed repair", async () => {
    respond = () => openAIResponse("still not JSON");
    await expect(reviewPage(input, config())).rejects.toThrow(/valid JSON|review reply/i);
    expect(calls).toHaveLength(2);
  });

  it("does not fall back on authentication errors or repeat the key", async () => {
    respond = () => failure(401, "Refused key vision-secret");
    const error = await reviewPage(input, config()).catch((reason: unknown) => reason);
    if (!(error instanceof Error)) throw new Error("Expected the request to fail.");
    expect(error.message).toMatch(/401/);
    expect(error.message).not.toContain("vision-secret");
    expect(calls).toHaveLength(1);
  });

  it.each(["unknown model", "Invalid JSON object in request body"])("does not treat an unrelated bad request as a schema compatibility failure: %s", async (message) => {
    const outcomes = [failure(400, message), openAIResponse(okReply)];
    respond = () => outcomes.shift()!;
    await expect(reviewPage(input, config())).rejects.toThrow(/400/);
    expect(calls).toHaveLength(1);
  });

  it("aborts a request when the configured timeout expires", async () => {
    const timeout = new AbortController();
    const deadline = vi.spyOn(AbortSignal, "timeout").mockReturnValue(timeout.signal);
    respond = (call) => new Promise<Response>((_resolve, reject) => {
      const signal = call.init.signal!;
      signal.addEventListener("abort", () => reject(signal.reason), { once: true });
      timeout.abort(new DOMException("Timed out", "TimeoutError"));
    });
    await expect(reviewPage(input, config("openai", { timeoutMs: 20 }))).rejects.toThrow(/timed out/i);
    expect(deadline).toHaveBeenCalledWith(20);
    expect(calls).toHaveLength(1);
  });

  it("honours an already aborted caller signal before fetching", async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(reviewPage(input, config(), controller.signal)).rejects.toThrow(/cancelled/i);
    expect(calls).toHaveLength(0);
  });

  it("stops an in-flight request without a repair after caller cancellation", async () => {
    const controller = new AbortController();
    respond = (call) => {
      controller.abort();
      call.init.signal!.throwIfAborted();
      throw new Error("The fetch signal was not cancelled.");
    };
    await expect(reviewPage(input, config(), controller.signal)).rejects.toThrow(/cancelled/i);
    expect(calls).toHaveLength(1);
  });
});
