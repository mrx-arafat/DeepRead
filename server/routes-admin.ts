// The admin's dashboard: adding, changing and removing profiles and their photos, and viewing DeepRead as someone else.
import { Hono } from "hono";
import type { Context } from "hono";
import { bodyLimit } from "hono/body-limit";
import { AI_PROVIDERS, AVATAR_PRESETS, isAiProviderId } from "../shared/types.ts";
import type { AdminProfile, AiProviderId, AdminShare, AiRequest, BookSummary, NewProfile, ProfileUpdate, Session } from "../shared/types.ts";
import type { Ai } from "./ai.ts";
import { isLimit, MAX_DAILY_LIMIT, MAX_SERVICE_MODELS, MAX_SERVICES } from "./api-services.ts";
import type { AppEnv } from "./app-env.ts";
import { isPhotoFile, MAX_PHOTO_BYTES, squarePhoto } from "./avatar.ts";
import type { Accounts } from "./deps.ts";
import { adminOnly, apiError, invalidSettings, readJsonObject } from "./http.ts";
import type { OpenRouter } from "./openrouter.ts";
import { isAvatarPreset, isProfileId, publicProfile, MAX_BADGE_CHARS, MAX_CODE_CHARS, MAX_NAME_CHARS, MIN_CODE_CHARS, ProfileError } from "./profiles.ts";
import type { StoredProfile } from "./profiles.ts";
import { serviceNotFound } from "./routes-openrouter.ts";
import { profileNotFound } from "./routes-session.ts";
import { startSession, toSession } from "./sessions.ts";
import type { SignedIn } from "./sessions.ts";

// Multipart framing adds a little to the file itself; the exact file size is checked after parsing.
const MULTIPART_SLACK_BYTES = 64 * 1024;
const PROFILE_HELP = 'send JSON like {"name": "Mina", "code": "246810", "preset": "smile-blue"}.';

const tooLarge = (c: Context): Response => apiError(c, 413, "too_large", "That picture is larger than 5 MB. Choose a smaller one.");
const notPhoto = (c: Context): Response =>
  apiError(c, 415, "not_image", "That file is not a picture DeepRead can use. Choose a PNG, JPEG or WebP.");

/** Checks the fields of a new profile (`whole`: all three) or of a change to one; the Response is the 400 to send instead. */
function readProfileFields(c: Context, body: Record<string, unknown>, whole: boolean): ProfileUpdate | Response {
  const fields: ProfileUpdate = {};

  if (whole || Object.hasOwn(body, "name")) {
    const name = typeof body.name === "string" ? body.name.trim() : "";
    if (name === "" || name.length > MAX_NAME_CHARS) {
      return apiError(c, 400, "invalid_name", `Give the profile a name of 1 to ${MAX_NAME_CHARS} characters.`);
    }
    fields.name = name;
  }

  if (whole || Object.hasOwn(body, "code")) {
    // Not trimmed: the code is exactly what was typed, and is typed the same way to sign in.
    const { code } = body;
    if (typeof code !== "string" || code.trim() === "" || code.length < MIN_CODE_CHARS || code.length > MAX_CODE_CHARS) {
      return apiError(c, 400, "invalid_code", `The code must be ${MIN_CODE_CHARS} to ${MAX_CODE_CHARS} characters long.`);
    }
    fields.code = code;
  }

  if (whole || Object.hasOwn(body, "preset")) {
    if (!isAvatarPreset(body.preset)) {
      return apiError(c, 400, "invalid_preset", `That picture is not one of DeepRead's. Pick one of: ${AVATAR_PRESETS.join(", ")}.`);
    }
    fields.preset = body.preset;
  }

  // Which AI helpers a profile may use, and which requests for one are turned down. Only a change to an existing profile.
  if (!whole) {
    for (const field of ["ai", "aiDismiss"] as const) {
      if (!Object.hasOwn(body, field)) continue;
      const list = body[field];
      if (!Array.isArray(list) || list.length > Object.keys(AI_PROVIDERS).length || !list.every(isAiProviderId)) {
        return apiError(c, 400, "invalid_ai", `${field} is a list of AI helpers. Pick from: ${Object.keys(AI_PROVIDERS).join(", ")}.`);
      }
      fields[field] = list;
    }
  }

  if (!whole && Object.hasOwn(body, "aiTranslation")) {
    if (typeof body.aiTranslation !== "boolean") {
      return apiError(c, 400, "invalid_ai_translation", "aiTranslation is true or false: whether AI may translate chapters for this profile.");
    }
    fields.aiTranslation = body.aiTranslation;
  }

  if (!whole && Object.hasOwn(body, "aiDailyLimit")) {
    if (body.aiDailyLimit !== null && !isLimit(body.aiDailyLimit)) {
      return apiError(c, 400, "invalid_limit", `The daily limit is a whole number of requests from 0 to ${MAX_DAILY_LIMIT}; 0 means no limit, and null the limit everyone has.`);
    }
    fields.aiDailyLimit = body.aiDailyLimit;
  }

  if (Object.hasOwn(body, "badge")) {
    const badge = typeof body.badge === "string" ? body.badge.trim() : null;
    if (badge === null || badge.length > MAX_BADGE_CHARS) {
      return apiError(c, 400, "invalid_badge", `A badge is up to ${MAX_BADGE_CHARS} characters. Leave it empty for none.`);
    }
    fields.badge = badge;
  }

  if (Object.keys(fields).length === 0) {
    return apiError(c, 400, "invalid_request", "Nothing to change. Send a new name, code, picture, badge or AI helpers.");
  }
  return fields;
}

/** The admin's routes. Every one needs the admin signed in, also while they view DeepRead as someone else. */
export function adminRoutes(accounts: Accounts, llm: Ai, openrouter: OpenRouter | undefined): Hono<AppEnv> {
  const { profiles, sessionKey } = accounts;
  const routes = new Hono<AppEnv>();
  const jsonLimit = bodyLimit({ maxSize: 16 * 1024, onError: (c) => invalidSettings(c, "the body is too large.") });

  routes.use("*", async (c, next) => (c.var.session?.actor.admin ? next() : adminOnly(c)));

  async function shown(profile: StoredProfile): Promise<AdminProfile> {
    const [view] = await profiles.describe([profile]);
    if (!view) throw new Error(`no dashboard view for profile ${profile.id}`);
    return view;
  }

  /** Runs `work`, answering a change the rules refuse (a taken name, the admin's code) with its 400. */
  async function withinRules(c: Context, work: () => Promise<Response>): Promise<Response> {
    try {
      return await work();
    } catch (error) {
      if (error instanceof ProfileError) return apiError(c, 400, error.code, error.message);
      throw error;
    }
  }

  routes.get("/profiles", async (c) => c.json(await profiles.describe(await profiles.list())));

  routes.post("/profiles", jsonLimit, async (c) => {
    const body = await readJsonObject(c);
    if (!body) return invalidSettings(c, PROFILE_HELP);
    const fields = readProfileFields(c, body, true);
    if (fields instanceof Response) return fields;
    // Read whole: name, code and preset were all checked.
    const made = fields as NewProfile;
    return withinRules(c, async () => c.json(await shown(await profiles.create(made)), 201));
  });

  routes.patch("/profiles/:id", jsonLimit, async (c) => {
    const id = c.req.param("id");
    if (!isProfileId(id)) return profileNotFound(c);
    const body = await readJsonObject(c);
    if (!body) return invalidSettings(c, PROFILE_HELP);
    const fields = readProfileFields(c, body, false);
    if (fields instanceof Response) return fields;
    return withinRules(c, async () => {
      const updated = await profiles.update(id, fields);
      return updated ? c.json(await shown(updated)) : profileNotFound(c);
    });
  });

  routes.put(
    "/profiles/:id/photo",
    bodyLimit({ maxSize: MAX_PHOTO_BYTES + MULTIPART_SLACK_BYTES, onError: tooLarge }),
    async (c) => {
      const id = c.req.param("id");
      if (!isProfileId(id) || !(await profiles.find(id))) return profileNotFound(c);
      let form: Record<string, unknown>;
      try {
        form = await c.req.parseBody();
      } catch {
        return apiError(c, 400, "invalid_upload", "The picture did not arrive whole. Choose it again.");
      }
      const file = form["file"];
      if (!(file instanceof File)) {
        return apiError(c, 400, "missing_file", "No picture was attached. Choose a PNG, JPEG or WebP and try again.");
      }
      if (file.size > MAX_PHOTO_BYTES) return tooLarge(c);
      // The name and declared type come from the browser; only the bytes say what the file is.
      const data = new Uint8Array(await file.arrayBuffer());
      if (!isPhotoFile(data)) return notPhoto(c);
      const photo = await squarePhoto(data);
      if (photo === "unreadable") return notPhoto(c);
      if (photo === "too_large") return apiError(c, 413, "too_large", "That picture has too many pixels to use. Choose a smaller one.");
      const updated = await profiles.setPhoto(id, photo);
      return updated ? c.json(await shown(updated)) : profileNotFound(c);
    },
  );

  routes.delete("/profiles/:id/photo", async (c) => {
    const id = c.req.param("id");
    const updated = isProfileId(id) ? await profiles.removePhoto(id) : null;
    return updated ? c.json(await shown(updated)) : profileNotFound(c);
  });

  routes.delete("/profiles/:id", async (c) => {
    const id = c.req.param("id");
    if (!isProfileId(id)) return profileNotFound(c);
    return withinRules(c, async () => {
      if (!(await profiles.remove(id))) return profileNotFound(c);
      const session = c.var.session;
      // The admin was viewing as this profile: they are back as themselves rather than signed out.
      if (session && session.profile.id === id) startSession(c, sessionKey, { ...session, profile: session.actor });
      return c.body(null, 204);
    });
  });

  /** The answer to send instead when one of these API services is not there, or has no model that could answer a reader; else null. */
  async function notShareable(c: Context, ids: readonly string[]): Promise<Response | null> {
    const services = (await openrouter?.describe())?.services ?? [];
    for (const id of ids) {
      const service = services.find((one) => one.id === id);
      if (!service) return serviceNotFound(c);
      if (!openrouter?.within([id]).usual()) {
        return apiError(c, 409, "service_not_ready", `${service.name} has no model a reader could use yet. Add one, or switch one on in Ask, before you share it.`);
      }
    }
    return null;
  }

  /** The answer to send instead when a reader cannot be given these models of a service, on offer or not; else null. */
  async function notGivable(c: Context, id: string, models: readonly string[]): Promise<Response | null> {
    const service = (await openrouter?.describe())?.services.find((one) => one.id === id);
    if (!service) return serviceNotFound(c);
    if (!models.every((model) => service.models.some((one) => one.id === model))) {
      return apiError(c, 400, "unknown_model", "That model is not on the list any more. Load the page again.");
    }
    return service.canAnswer ? null : apiError(c, 409, "service_not_ready", `${service.name} needs its API key before you share it.`);
  }

  /**
   * Shares one API service with one reader. A service is the admin's alone until they do. `models` names the ones to give,
   * on offer to others or not, and "all" is every one on offer. Without it the service is shared as it is with anyone, and
   * a reader who has chosen models of it keeps just those: only the admin's word for "all" gives more.
   */
  routes.put("/profiles/:id/services/:service", jsonLimit, async (c) => {
    const { id, service } = c.req.param();
    const profile = isProfileId(id) ? await profiles.find(id) : null;
    if (!profile) return profileNotFound(c);
    const models = (await c.req.text()) === "" ? undefined : ((await readJsonObject(c))?.models ?? null);
    const named = Array.isArray(models) && models.length > 0 && models.length <= MAX_SERVICE_MODELS && models.every((one) => typeof one === "string");
    if (models !== undefined && models !== "all" && !named) {
      return invalidSettings(c, `models is "all", or a list of 1 to ${MAX_SERVICE_MODELS} model ids of this service.`);
    }
    return withinRules(c, async () => {
      // The admin's own profile is refused by the profiles, whatever the state of the service.
      const refused = profile.admin ? null : named ? await notGivable(c, service, models) : await notShareable(c, [service]);
      if (refused) return refused;
      const shared = models === undefined ? await profiles.shareServices(id, [service]) : await profiles.shareModels(id, service, named ? models : "all");
      return shared ? c.json(await shown(shared)) : profileNotFound(c);
    });
  });

  routes.delete("/profiles/:id/services/:service", async (c) => {
    const { id, service } = c.req.param();
    if (!isProfileId(id)) return profileNotFound(c);
    return withinRules(c, async () => {
      // Taken back first and never refused for the state of the service, so nothing can keep a reader in.
      const stopped = await profiles.stopSharing(id, service);
      if (!stopped) return profileNotFound(c);
      const there = (await openrouter?.describe())?.services.some((one) => one.id === service);
      return there ? c.json(await shown(stopped)) : serviceNotFound(c);
    });
  });

  // Ends every session of the profile at once, such as one on a lost phone; the code is unchanged.
  routes.post("/profiles/:id/sign-out", async (c) => {
    const id = c.req.param("id");
    if (!isProfileId(id)) return profileNotFound(c);
    return withinRules(c, async () => ((await profiles.signOut(id)) ? c.body(null, 204) : profileNotFound(c)));
  });

  routes.post("/impersonate/:id", async (c) => {
    const session = c.var.session;
    if (!session) return adminOnly(c);
    const id = c.req.param("id");
    const target = isProfileId(id) ? await profiles.find(id) : null;
    if (!target) return profileNotFound(c);
    // Ends when the admin's own sign-in does: viewing as someone never lengthens a session.
    const viewing: SignedIn = { profile: target, actor: session.actor, expiresAt: session.expiresAt };
    startSession(c, sessionKey, viewing);
    return c.json(toSession(viewing) satisfies Session);
  });

  // What readers have asked the admin for, oldest first: what the admin sees first, and what the profile menu counts.
  routes.get("/ai-requests", async (c) => {
    const waiting: AiRequest[] = (await profiles.list()).flatMap((profile) =>
      profile.admin
        ? []
        : Object.entries(profile.aiRequests ?? {}).flatMap(([helper, requestedAt]) =>
            isAiProviderId(helper) && typeof requestedAt === "string" ? [{ profile: publicProfile(profile), helper, requestedAt }] : [],
          ),
    );
    return c.json(waiting.sort((a, b) => a.requestedAt.localeCompare(b.requestedAt) || a.profile.name.localeCompare(b.profile.name)));
  });

  /** The profile and helper named in an address, or the answer to send instead. */
  function requestOf(c: Context<AppEnv>): { id: string; helper: AiProviderId } | Response {
    const { profileId, helper } = c.req.param() as { profileId: string; helper: string };
    if (!isProfileId(profileId)) return profileNotFound(c);
    if (!isAiProviderId(helper)) {
      return apiError(c, 400, "invalid_ai", `Unknown AI helper. Pick one of: ${Object.keys(AI_PROVIDERS).join(", ")}.`);
    }
    return { id: profileId, helper };
  }

  const nothingToGive = (c: Context, helper: AiProviderId): Response =>
    apiError(c, 409, "ai_not_installed", `${AI_PROVIDERS[helper]} is not set up on this server yet, so there is nothing to give. Set it up first.`);

  /** A request for the API Model is answered by sharing services, and the admin says which: none is ever chosen for them. */
  async function approveServices(c: Context<AppEnv>, id: string): Promise<Response> {
    if (!openrouter?.shareable()) return nothingToGive(c, "openrouter");
    const services = (await readJsonObject(c))?.services ?? [];
    if (!Array.isArray(services) || services.length > MAX_SERVICES || !services.every((one) => typeof one === "string")) {
      return invalidSettings(c, `services is a list of 1 to ${MAX_SERVICES} service ids, such as {"services": ["main"]}.`);
    }
    if (services.length === 0) return apiError(c, 400, "choose_service", "Choose at least one AI service to share.");
    const refused = await notShareable(c, services);
    if (refused) return refused;
    const shared = await profiles.shareServices(id, services);
    return shared ? c.json(await shown(shared)) : profileNotFound(c);
  }

  // Approving is one change on the server, not the dashboard's list with one more helper in it, so two approvals never overwrite each other.
  routes.post("/ai-requests/:profileId/:helper/approve", jsonLimit, async (c) => {
    const found = requestOf(c);
    if (found instanceof Response) return found;
    const { id, helper } = found;
    if (helper === "openrouter") return withinRules(c, () => approveServices(c, id));
    const provider = (await llm.statusFor({ allowed: "all" })).providers.find((one) => one.id === helper);
    if (!provider?.installed) return nothingToGive(c, helper);
    return withinRules(c, async () => {
      const granted = await profiles.grantAi(id, helper);
      return granted ? c.json(await shown(granted)) : profileNotFound(c);
    });
  });

  routes.delete("/ai-requests/:profileId/:helper", async (c) => {
    const found = requestOf(c);
    if (found instanceof Response) return found;
    return withinRules(c, async () => {
      const updated = await profiles.update(found.id, { aiDismiss: [found.helper] });
      return updated ? c.json(await shown(updated)) : profileNotFound(c);
    });
  });

  // Every book shared between profiles, so the admin can see what goes where and stop any of it.
  routes.get("/shares", async (c) => {
    const people = new Map((await profiles.list()).map((profile) => [profile.id, publicProfile(profile)]));
    const shelves = new Map<string, Promise<BookSummary[]>>();
    const titleOf = async (ownerId: string, bookId: string) => {
      if (!shelves.has(ownerId)) shelves.set(ownerId, profiles.library(ownerId).list());
      return (await shelves.get(ownerId))?.find((book) => book.id === bookId)?.title;
    };
    const list: AdminShare[] = [];
    for (const share of await profiles.shares.list()) {
      const owner = people.get(share.ownerId);
      const recipient = people.get(share.recipientId);
      const title = owner && recipient ? await titleOf(share.ownerId, share.bookId) : undefined;
      if (owner && recipient && title !== undefined) list.push({ owner, recipient, bookId: share.bookId, title, sharedAt: share.sharedAt });
    }
    return c.json(list.sort((a, b) => b.sharedAt.localeCompare(a.sharedAt)));
  });

  routes.delete("/shares/:ownerId/:bookId/:recipientId", async (c) => {
    const { ownerId, bookId, recipientId } = c.req.param();
    const stopped = await profiles.shares.remove(ownerId, bookId, recipientId);
    return stopped ? c.body(null, 204) : apiError(c, 404, "share_not_found", "That book is not shared with them any more.");
  });

  routes.delete("/impersonate", (c) => {
    const session = c.var.session;
    if (!session) return adminOnly(c);
    const own: SignedIn = { ...session, profile: session.actor };
    startSession(c, sessionKey, own);
    return c.json(toSession(own) satisfies Session);
  });

  return routes;
}
