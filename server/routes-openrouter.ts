import { Hono } from "hono";
import type { Context } from "hono";
import { bodyLimit } from "hono/body-limit";
import type { ApiServicePatch, OpenRouterAdminView, OpenRouterPatch, OpenRouterView } from "../shared/types.ts";
import type { Ai } from "./ai.ts";
import type { AppEnv } from "./app-env.ts";
import { adminOnly, apiError, invalidSettings, readJsonObject } from "./http.ts";
import { OpenRouterError } from "./openrouter.ts";
import type { OpenRouter } from "./openrouter.ts";
import type { ReviewSettings } from "./pdf-review/settings.ts";
import type { Profiles } from "./profiles.ts";

const NOTHING_TO_CHANGE =
  'send JSON like {"apiKey": "sk-or-...", "model": "vendor/model-name", "dailyLimit": 100, "baseUrl": "https://api.openai.com/v1"}; null takes away what was saved.';

export const serviceNotFound = (c: Context): Response => apiError(c, 404, "not_found", "That service is not there any more. Load the page again.");

/** The change to a service in a request body, or what is wrong with it. */
function readServicePatch(body: Record<string, unknown>): ApiServicePatch | string {
  const patch: ApiServicePatch = {};
  const { name, apiKey, models } = body;
  if (name !== undefined) {
    if (typeof name !== "string") return "name is text.";
    patch.name = name;
  }
  if (apiKey !== undefined) {
    if (apiKey !== null && typeof apiKey !== "string") return "apiKey is text, or null to take away what was saved.";
    patch.apiKey = apiKey;
  }
  if (models !== undefined) {
    const isModel = (one: unknown): one is { id: string; offered: boolean } =>
      typeof one === "object" && one !== null && "id" in one && typeof one.id === "string" && "offered" in one && typeof one.offered === "boolean";
    if (!Array.isArray(models) || !models.every(isModel)) return "models is a list of {id, offered}.";
    patch.models = models.map(({ id, offered }) => ({ id: id.trim(), offered }));
  }
  return Object.keys(patch).length > 0 ? patch : 'send JSON like {"name": "OpenRouter", "apiKey": "...", "models": [{"id": "vendor/model-name", "offered": true}]}.';
}

/**
 * The admin's side of the API model: the services with their addresses, keys and models, which model is the usual one,
 * and the means to try them. Who may use a service is on the profiles (routes-admin.ts). Only the admin reaches these,
 * also while viewing as someone else, and the key is only ever received here, never sent back.
 */
export function openrouterRoutes(deps: {
  openrouter: OpenRouter;
  llm: Ai;
  profiles: Pick<Profiles, "forgetService">;
  /** PDF review, which sends pages to one of the services; undefined where there is none, but never left out by mistake. */
  review: Pick<ReviewSettings, "forgetService"> | undefined;
}): Hono<AppEnv> {
  const { openrouter, llm, profiles, review } = deps;
  const routes = new Hono<AppEnv>();
  const jsonLimit = bodyLimit({ maxSize: 16 * 1024, onError: (c) => invalidSettings(c, "the body is too large.") });

  routes.use("*", async (c, next) => (c.var.session?.actor.admin ? next() : adminOnly(c)));

  // For the changes that can put another service where a known one stood: PDF review stops sending pages to it, and it is
  // the admin's alone until they share it.
  const forget = async (service: string): Promise<void> => {
    await review?.forgetService(service);
    await profiles.forgetService(service);
  };

  async function view(): Promise<OpenRouterAdminView> {
    const [described, status, balance] = await Promise.all([openrouter.describe(), llm.status(), openrouter.balance()]);
    const services = await Promise.all(
      described.services.map(async (service) => {
        const spent = await openrouter.balance(service.id);
        return { ...service, ...(spent && { balance: spent }) };
      }),
    );
    return { ...described, services, active: status.active, ...(balance && { balance }) };
  }

  /** Makes a change and answers with the page's new view, or with what the change got wrong. */
  async function changed(c: Context<AppEnv>, change: () => Promise<OpenRouterView | null>): Promise<Response> {
    try {
      if (!(await change())) return serviceNotFound(c);
    } catch (error) {
      if (error instanceof OpenRouterError) return apiError(c, 400, error.code, error.message);
      throw error;
    }
    return c.json(await view());
  }

  routes.get("/", async (c) => c.json(await view()));

  routes.put("/", jsonLimit, async (c) => {
    const body = await readJsonObject(c);
    if (!body) return invalidSettings(c, NOTHING_TO_CHANGE);
    const patch: OpenRouterPatch = {};
    for (const field of ["apiKey", "model", "baseUrl"] as const) {
      if (!Object.hasOwn(body, field)) continue;
      const value = body[field];
      if (value !== null && typeof value !== "string") return invalidSettings(c, `${field} is text, or null to take away what was saved.`);
      patch[field] = value;
    }
    if (Object.hasOwn(body, "dailyLimit")) {
      const value = body.dailyLimit;
      if (value !== null && typeof value !== "number") return invalidSettings(c, "dailyLimit is a number, or null to take away what was saved.");
      patch.dailyLimit = value;
    }
    if (Object.keys(patch).length === 0) return invalidSettings(c, NOTHING_TO_CHANGE);
    return changed(c, () => openrouter.save(patch, forget));
  });

  routes.post("/services", jsonLimit, async (c) => {
    const body = await readJsonObject(c);
    if (!body || typeof body.name !== "string" || typeof body.baseUrl !== "string" || (body.apiKey !== undefined && typeof body.apiKey !== "string")) {
      return invalidSettings(c, 'send JSON like {"name": "OpenAI", "baseUrl": "https://api.openai.com/v1", "apiKey": "..."}.');
    }
    const { name, baseUrl, apiKey } = body;
    return changed(c, () => openrouter.addService({ name, baseUrl, ...(apiKey !== undefined && { apiKey }) }, forget));
  });

  routes.put("/services/:id", jsonLimit, async (c) => {
    const body = await readJsonObject(c);
    const patch = body ? readServicePatch(body) : "send a JSON object.";
    if (typeof patch === "string") return invalidSettings(c, patch);
    return changed(c, () => openrouter.changeService(c.req.param("id"), patch, forget));
  });

  routes.delete("/services/:id", (c) => changed(c, () => openrouter.removeService(c.req.param("id"), forget)));

  // The model that answers everything unless a reader picks another in Ask.
  routes.put("/usual", jsonLimit, async (c) => {
    const id = (await readJsonObject(c))?.id;
    if (typeof id !== "string") return invalidSettings(c, 'send JSON like {"id": "main:vendor/model-name"}.');
    return changed(c, () => openrouter.setUsual(id));
  });

  // Asks a model for one word: it costs a fraction of a cent, and tells the admin at once whether the key and model work.
  // With no body it is the usual model.
  routes.post("/test", jsonLimit, async (c) => {
    const id = (await readJsonObject(c))?.id;
    return c.json(await openrouter.test(typeof id === "string" ? id : undefined));
  });

  routes.get("/models", async (c) => {
    try {
      return c.json(await openrouter.models(c.req.query("service")));
    } catch (error) {
      if (error instanceof OpenRouterError) return apiError(c, 502, error.code, error.message);
      throw error;
    }
  });

  return routes;
}
