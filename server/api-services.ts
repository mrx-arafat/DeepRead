// The API services the admin has set up, as they are kept in <dataDir>/openrouter.json, and which of them is in use.
// The first service, "main", is the file's top level (apiKey, model, baseUrl) and falls back to .env. It has stood there
// since DeepRead knew one service only, so an older version put back on this data still finds a helper that works. The
// other services stand beside it in `services`, and `usual` names the model that answers when it is not main's own.
import { readFileSync } from "node:fs";
import { MAX_ASK_MODEL_NAME_CHARS, OPENROUTER_BASE_URL } from "../shared/types.ts";
import type { ApiServiceModel } from "../shared/types.ts";
import { plainModelName } from "../shared/modelMakers.ts";

export const MAIN_SERVICE = "main";
export const MAX_SERVICES = 12;
export const MAX_SERVICE_MODELS = 30;
export const MAX_SERVICE_NAME_CHARS = 40;
export const MODEL_SHAPE = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,119}$/;
export const MAX_DAILY_LIMIT = 100_000;
/** A reader's requests a day when neither the admin nor .env says: enough to read a good deal, far from a runaway. */
const DEFAULT_DAILY_LIMIT = 100;
const ANTHROPIC_HOST = "api.anthropic.com";
const SERVICE_ID = /^[a-z0-9]{1,16}$/;

export type SavedService = { id: string; name: string; baseUrl: string; apiKey?: string; models: ApiServiceModel[] };
/** One model of one service. */
export type Pick = { service: string; model: string };
export type Saved = {
  apiKey?: string;
  model?: string;
  dailyLimit?: number;
  baseUrl?: string;
  /** What readers see the main service called. */
  name?: string;
  /** The main service's models with their names, and whether each is offered. Its own `model` need not be among them. */
  models?: ApiServiceModel[];
  services?: SavedService[];
  usual?: Pick;
};
export type Env = Record<string, string | undefined>;

export const isLimit = (value: unknown): value is number => typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= MAX_DAILY_LIMIT;
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const isText = (value: unknown): value is string => typeof value === "string" && value !== "";
const stripSlashes = (address: string): string => address.replace(/\/+$/, "");

/** The address as it is kept, without a trailing slash, or null when it is not one a Chat Completions API could be at. */
export function parseBaseUrl(text: string): string | null {
  const trimmed = text.trim();
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return null;
  }
  // A query or fragment would end up in the middle of every address built from this one, and credentials in the address
  // would be kept in the clear: the key has its own place.
  const plain = (url.protocol === "http:" || url.protocol === "https:") && !/[?#]/.test(trimmed) && url.username === "" && url.password === "";
  // The address of the API, not of one endpoint: a pasted .../chat/completions is the most common slip.
  return plain ? stripSlashes(`${url.origin}${url.pathname}`).replace(/\/chat\/completions$/i, "") : null;
}

/** The host of an address, which tells one service from another in words; the address itself if it has none. */
export function hostOf(address: string): string {
  try {
    return new URL(address).host;
  } catch {
    return address;
  }
}

function readModels(value: unknown): ApiServiceModel[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((one): ApiServiceModel[] =>
    isRecord(one) && typeof one.id === "string" && MODEL_SHAPE.test(one.id)
      ? [{ id: one.id, name: isText(one.name) && one.name.trim() !== "" ? one.name.slice(0, MAX_ASK_MODEL_NAME_CHARS) : plainModelName(one.id), offered: one.offered === true }]
      : [],
  );
}

function readServices(value: unknown): SavedService[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((one): SavedService[] => {
    if (!isRecord(one) || !isText(one.id) || !SERVICE_ID.test(one.id) || one.id === MAIN_SERVICE || !isText(one.baseUrl)) return [];
    const baseUrl = parseBaseUrl(one.baseUrl);
    if (baseUrl === null) return [];
    return [{ id: one.id, name: isText(one.name) ? one.name : unnamed(kindOf(baseUrl)), baseUrl, ...(isText(one.apiKey) && { apiKey: one.apiKey }), models: readModels(one.models) }];
  });
}

/** What the admin saved. A file that is missing or makes no sense is an admin who has saved nothing. */
export function readSaved(file: string): Saved {
  try {
    const parsed: unknown = JSON.parse(readFileSync(file, "utf8"));
    if (!isRecord(parsed)) return {};
    const { apiKey, model, dailyLimit, baseUrl, name, usual } = parsed;
    const address = typeof baseUrl === "string" ? parseBaseUrl(baseUrl) : null;
    const models = readModels(parsed.models);
    const services = readServices(parsed.services);
    return {
      ...(isText(apiKey) && { apiKey }),
      ...(isText(model) && { model }),
      ...(isLimit(dailyLimit) && { dailyLimit }),
      ...(address !== null && { baseUrl: address }),
      ...(isText(name) && { name }),
      ...(models.length > 0 && { models }),
      ...(services.length > 0 && { services }),
      ...(isRecord(usual) && isText(usual.service) && isText(usual.model) && { usual: { service: usual.service, model: usual.model } }),
    };
  } catch {
    return {};
  }
}

/** A pick as readers and the admin page send it. A service's id has no colon; a model's may ("llama3.2:3b"). */
export const pickId = ({ service, model }: Pick): string => `${service}:${model}`;

export function parsePick(id: string): Pick | null {
  const colon = id.indexOf(":");
  return colon > 0 && colon < id.length - 1 ? { service: id.slice(0, colon), model: id.slice(colon + 1) } : null;
}

/** One service ready to be asked, with the model to ask it for. */
export type Resolved = {
  service: string;
  /** What readers see it called. */
  name: string;
  apiKey: string | null;
  keySource: "admin" | "env" | null;
  model: string | null;
  modelSource: "admin" | "env" | null;
  baseUrl: string;
  baseUrlSource: "admin" | "env" | null;
  /** OpenRouter alone gets the extras that only it takes, and asks for a key made the way it makes them. */
  isOpenRouter: boolean;
  isAnthropic: boolean;
};

type Kind = { isOpenRouter: boolean; isAnthropic: boolean; baseUrl: string };

/** How DeepRead names a service in a message: OpenRouter, Anthropic, or the host of the address. */
export const serviceLabel = ({ isOpenRouter, isAnthropic, baseUrl }: Kind): string => (isOpenRouter ? "OpenRouter" : isAnthropic ? "Anthropic" : hostOf(baseUrl));

/**
 * What a service is called until the admin names it. Readers see this name in Ask, in their notes and in exports, so it
 * is never the host: an address, and one on the admin's own network above all, is not theirs to be told.
 */
const unnamed = ({ isOpenRouter, isAnthropic }: Kind): string => (isOpenRouter ? "OpenRouter" : isAnthropic ? "Anthropic" : "API service");

const kindOf = (baseUrl: string): Kind => ({
  baseUrl,
  isOpenRouter: baseUrl.toLowerCase() === OPENROUTER_BASE_URL,
  isAnthropic: hostOf(baseUrl).toLowerCase() === ANTHROPIC_HOST,
});

const fromEnv = (env: Env, name: string): string | null => env[name]?.trim() || null;

export function dailyLimitOf(saved: Saved, env: Env): number {
  const limit = Number(fromEnv(env, "OPENROUTER_DAILY_LIMIT") ?? Number.NaN);
  return saved.dailyLimit ?? (isLimit(limit) ? limit : DEFAULT_DAILY_LIMIT);
}

/** The main service: what the admin saved, then .env, then OpenRouter's address. */
export function mainService(saved: Saved, env: Env): Resolved {
  const apiKey = saved.apiKey ?? fromEnv(env, "OPENROUTER_API_KEY");
  const model = saved.model ?? fromEnv(env, "OPENROUTER_MODEL");
  const envRaw = fromEnv(env, "OPENROUTER_BASE_URL");
  // Read like a saved one; a value that is not an address at all is kept, so the first request says what is wrong with it.
  const envBaseUrl = envRaw === null ? null : (parseBaseUrl(envRaw) ?? envRaw);
  const kind = kindOf(stripSlashes(saved.baseUrl ?? envBaseUrl ?? OPENROUTER_BASE_URL));
  return {
    service: MAIN_SERVICE,
    name: saved.name ?? unnamed(kind),
    apiKey,
    keySource: saved.apiKey ? "admin" : apiKey ? "env" : null,
    model,
    modelSource: saved.model ? "admin" : model ? "env" : null,
    baseUrlSource: saved.baseUrl ? "admin" : envBaseUrl ? "env" : null,
    ...kind,
  };
}

/** A service by its id, or null when the admin has taken it away. A service beside the main one has no model of its own. */
export function serviceById(saved: Saved, env: Env, id: string): Resolved | null {
  if (id === MAIN_SERVICE) return mainService(saved, env);
  const found = saved.services?.find((one) => one.id === id);
  if (!found) return null;
  return {
    service: found.id,
    name: found.name,
    apiKey: found.apiKey ?? null,
    keySource: found.apiKey ? "admin" : null,
    model: null,
    modelSource: null,
    baseUrlSource: "admin",
    ...kindOf(found.baseUrl),
  };
}

/** The models the admin picked from a service. The main service's own model is always one of them, offered unless it says not. */
export function modelsOf(saved: Saved, env: Env, id: string): ApiServiceModel[] {
  if (id !== MAIN_SERVICE) return saved.services?.find((one) => one.id === id)?.models ?? [];
  const listed = saved.models ?? [];
  const { model } = mainService(saved, env);
  return model === null || listed.some((one) => one.id === model) ? listed : [{ id: model, name: plainModelName(model), offered: true }, ...listed];
}

/** The model that answers everything unless a reader picks another: the admin's choice while it still stands, else main's own. */
export function usualPick(saved: Saved, env: Env): Pick | null {
  const { usual } = saved;
  if (usual && modelsOf(saved, env, usual.service).some((one) => one.id === usual.model)) return usual;
  const { model } = mainService(saved, env);
  return model === null ? null : { service: MAIN_SERVICE, model };
}

/** The usual model with its service; the main service with no model while none is chosen. */
export function usualService(saved: Saved, env: Env): Resolved {
  const pick = usualPick(saved, env);
  const service = pick && serviceById(saved, env, pick.service);
  return service ? { ...service, model: pick.model } : mainService(saved, env);
}

/** Whether a service can be asked: OpenRouter and Anthropic always want a key, one on the admin's own computer may not. */
export const canAnswer = ({ apiKey, isOpenRouter, isAnthropic }: Resolved): boolean => apiKey !== null || !(isOpenRouter || isAnthropic);

/** Whether the main service holds nothing at all, so the next one added takes its place. */
export function mainIsBare(saved: Saved, env: Env): boolean {
  const main = mainService(saved, env);
  return main.apiKey === null && main.model === null && main.baseUrlSource === null && !saved.models?.length;
}

export const serviceIds = (saved: Saved, env: Env): string[] => [...(mainIsBare(saved, env) ? [] : [MAIN_SERVICE]), ...(saved.services ?? []).map((one) => one.id)];
