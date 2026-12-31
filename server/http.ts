import type { Context } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import { LANGUAGES } from "../shared/types.ts";
import type { ApiError, ExplainMode, LangCode } from "../shared/types.ts";
import type { AppEnv } from "./app-env.ts";

/** Every non-2xx answer goes through here so the client always gets the same `ApiError` shape. */
export function apiError(c: Context, status: ContentfulStatusCode, error: string, message: string, detail?: string): Response {
  const body: ApiError = { error, message, ...(detail !== undefined && { detail }) };
  return c.json(body, status);
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function isLangCode(value: unknown): value is LangCode {
  return typeof value === "string" && Object.hasOwn(LANGUAGES, value);
}

// A Record type makes this list exhaustive: adding a mode to the contract fails to compile until handled here.
export const EXPLAIN_MODES: Record<ExplainMode, true> = { word: true, simple: true, example: true, native: true, deep: true };

export function isExplainMode(value: unknown): value is ExplainMode {
  return typeof value === "string" && Object.hasOwn(EXPLAIN_MODES, value);
}

export async function readJsonObject(c: Context): Promise<Record<string, unknown> | null> {
  try {
    const body: unknown = await c.req.json();
    return isRecord(body) ? body : null;
  } catch {
    return null;
  }
}

/** The string at `key` if it is non-empty (after trimming) and within `maxLength`, otherwise null. */
export function readString(body: Record<string, unknown>, key: string, maxLength: number): string | null {
  const value = body[key];
  if (typeof value !== "string" || value.trim() === "" || value.length > maxLength) return null;
  return value;
}

/** A request that no page of DeepRead sends, unless it is older than the server: the reader hears what to do, and `detail` says what was wrong. */
export const notUnderstood = (c: Context, error: string, detail: string): Response =>
  apiError(c, 400, error, "That did not work. Reload the page and try again.", detail);

export const invalidBody = (c: Context, detail: string): Response => notUnderstood(c, "invalid_request", detail);

export const invalidLang = (c: Context): Response => notUnderstood(c, "invalid_lang", `Pick one of: ${Object.keys(LANGUAGES).join(", ")}.`);

/** The same from a page that only the admin sees, who set DeepRead up and is told what was wrong. */
export const invalidSettings = (c: Context, detail: string): Response =>
  apiError(c, 400, "invalid_request", `The request was not understood: ${detail}`);

/** A note, a connection or a word with more in it than DeepRead keeps. */
export const tooLong = (c: Context): Response =>
  apiError(c, 400, "invalid_request", "That is too long to save. Make it shorter, then try again.");

/** Whether whoever asks can act on a message about how DeepRead is set up: the admin, or anyone where there are no profiles. */
export const runsDeepRead = (c: Context<AppEnv>): boolean => !c.var.session || c.var.session.actor.admin;

export const invalidId = (c: Context): Response =>
  apiError(c, 400, "invalid_id", "This link does not lead to a book. Open the book from your library.");

export const bookNotFound = (c: Context): Response =>
  apiError(c, 404, "book_not_found", "That book is not in your library. It may have been removed.");

export const chapterNotFound = (c: Context): Response =>
  apiError(c, 404, "chapter_not_found", "That chapter was not found in this book.");

export const blockNotFound = (c: Context): Response =>
  apiError(c, 404, "block_not_found", "That paragraph was not found in this chapter.");

/** A book another profile shared with the reader: only its owner changes it, or passes it on. */
export const sharedReadOnly = (c: Context, owner: string | undefined): Response =>
  apiError(c, 403, "shared_read_only", `${owner ?? "Its owner"} shared this book with you, so only they can change or share it.`);

/** With profiles: nobody signed in, or the profile signed in as has been removed. */
export const signInRequired = (c: Context): Response =>
  apiError(c, 401, "sign_in_required", "Choose your profile to keep reading.");

/** With profiles: something only the admin may do, asked by someone else. */
export const adminOnly = (c: Context): Response => apiError(c, 403, "admin_only", "Only the admin can do that.");
