// STUB: replaced by o3-review-core
import type { ReviewPageInput, ReviewReply } from "./types.ts";

export type VisionConfig = { baseUrl: string; apiKey: string | null; model: string; kind: "openai" | "anthropic"; maxImages: number; timeoutMs: number };
export async function reviewPage(input: ReviewPageInput, config: VisionConfig, signal?: AbortSignal): Promise<ReviewReply> {
  throw new Error("not implemented");
}
