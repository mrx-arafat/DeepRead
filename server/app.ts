import { serveStatic } from "@hono/node-server/serve-static";
import { Hono } from "hono";
import type { MiddlewareHandler } from "hono";
import { HTTPException } from "hono/http-exception";
import { join } from "node:path";
import type { QuickTranslation, StorageView } from "../shared/types.ts";
import type { AppEnv } from "./app-env.ts";
import type { AppDeps } from "./deps.ts";
import { apiError, invalidBody, invalidLang, isLangCode, signInRequired } from "./http.ts";
import { LibraryClosedError } from "./library.ts";
import { accessGuard } from "./local-only.ts";
import { reviewRoutes, reviewAdminRoutes } from "./pdf-review/routes.ts";
import { adminRoutes } from "./routes-admin.ts";
import { aiRoutes } from "./routes-ai.ts";
import { booksRoutes, collectionsRoutes } from "./routes-books.ts";
import { openrouterRoutes } from "./routes-openrouter.ts";
import { handoffAdminRoutes, handoffRoutes } from "./routes-handoff.ts";
import { hearRoutes } from "./routes-hear.ts";
import { translationAdminRoutes, translationRoutes } from "./routes-translation.ts";
import { voiceRoutes } from "./routes-voice.ts";
import { searchRoutes } from "./routes-search.ts";
import { connectionsRoutes } from "./routes-connections.ts";
import { readingRoutes } from "./routes-reading.ts";
import { wordsRoutes } from "./routes-words.ts";
import { sharesRoutes } from "./routes-shares.ts";
import { friendsRoutes } from "./routes-friends.ts";
import { sessionRoutes } from "./routes-session.ts";
import { readerGuard } from "./sessions.ts";

const MAX_TRANSLATE_CHARS = 200;

/**
 * Refuses a request meant for someone other than who is signed in: another tab may have signed them in since the page was
 * opened, and what it saves or asks for (a place or a note can wait in a browser for days) must not be theirs instead.
 * The page names its reader; one from before pages did is not checked. The admin reading as someone is that reader.
 */
const readerNamed: MiddlewareHandler<AppEnv> = async (c, next) => {
  const meant = c.req.header("x-deepread-reader");
  if (!meant || meant === (c.var.session?.profile.id ?? "single")) return next();
  return apiError(c, 409, "reader_changed", "Someone else is signed in now. Switch back to your profile and try again.");
};

export function createApp(deps: AppDeps): Hono<AppEnv> {
  const app = new Hono<AppEnv>();

  app.use("/api/*", accessGuard(deps.remoteKey, deps.publicOrigin));
  app.get("/api/health", (c) => c.json({ ok: true }));
  // Before the guard below: the profile picker shows these to people who have not signed in yet.
  app.route("/api", sessionRoutes(deps.accounts));

  // Every route after this reads c.var.library, the books of whoever is signed in; with profiles, nobody gets no further.
  app.use("/api/*", readerGuard(deps));
  // Before every address below, so nothing is read, fetched or stored for the wrong reader, whatever is added there.
  app.use("/api/*", readerNamed);
  if (deps.accounts) app.route("/api/admin", adminRoutes(deps.accounts, deps.llm, deps.openrouter));
  // The admin's API services: only with profiles on, where there is an admin to hold them (with one library, .env does it).
  if (deps.accounts && deps.openrouter) app.route("/api/admin/openrouter", openrouterRoutes({ openrouter: deps.openrouter, llm: deps.llm, profiles: deps.accounts.profiles, review: deps.pdfReview?.settings }));
  // Whether readers may have chapters translated, and by which service: only with profiles on (with one library, the reader may).
  if (deps.accounts && deps.translation) app.route("/api/admin/translation", translationAdminRoutes({ ...deps.translation, llm: deps.llm }));
  // Whether readers get the button that opens a deep dive in an outside chat: only with profiles on (with one library, they do).
  if (deps.accounts && deps.handoff) app.route("/api/admin/handoff", handoffAdminRoutes(deps.handoff));
  // Not `total`: it adds up every profile's books, and one reader's business is their own.
  app.get("/api/storage", async (c) => {
    const { used, limit, where } = await c.var.library.usage();
    return c.json({ used, limit, where } satisfies StorageView);
  });

  app.get("/api/translate", async (c) => {
    const text = (c.req.query("q") ?? "").trim();
    const lang = c.req.query("lang");
    if (text === "") return invalidBody(c, "q (the text to translate) is required.");
    if (text.length > MAX_TRANSLATE_CHARS) {
      return apiError(c, 400, "too_long", `Quick translation works on up to ${MAX_TRANSLATE_CHARS} characters. Select less text.`);
    }
    if (!isLangCode(lang)) return invalidLang(c);
    try {
      const translation = await deps.quickTranslate(text, lang);
      return c.json({ text, translation, lang } satisfies QuickTranslation);
    } catch (error) {
      // Expected now and then (the endpoint is unofficial); the UI falls back to the AI word explanation.
      console.warn("quick translate failed:", error instanceof Error ? error.message : error);
      return apiError(c, 502, "translate_unavailable", "Quick translation is not available right now.");
    }
  });

  if (deps.translation) app.route("/api", translationRoutes({ ...deps.translation, accounts: deps.accounts, llm: deps.llm }));
  if (deps.handoff) app.route("/api", handoffRoutes(deps.handoff));
  // The natural voice: every server says whether it reads it; only one with a voice box has the address that does.
  app.route("/api", voiceRoutes({ voice: deps.voice, accounts: deps.accounts }));
  // Speaking instead of typing: every server says which languages it understands; one without a hearing box, none.
  app.route("/api", hearRoutes({ hear: deps.hear }));
  // Sharing is between profiles, so without them these addresses are unknown like any other.
  if (deps.accounts) app.route("/api", sharesRoutes(deps.accounts));
  if (deps.accounts) app.route("/api", friendsRoutes(deps.accounts));
  app.route("/api/search", searchRoutes());
  app.route("/api/words", wordsRoutes());
  app.route("/api/connections", connectionsRoutes());
  app.route("/api/reading", readingRoutes());
  app.route("/api/books", reviewRoutes(deps.pdfReview?.jobs));
  if (deps.accounts && deps.pdfReview?.settings) app.route("/api/admin/pdf-review", reviewAdminRoutes({ settings: deps.pdfReview.settings, jobs: deps.pdfReview.jobs }));
  app.route("/api/books", booksRoutes({ uploadAnswerMs: deps.uploadAnswerMs, parsePdf: deps.parsePdf, parseEpub: deps.parseEpub, fetchBook: deps.fetchBook, renderCover: deps.renderCover, reviewJobs: deps.pdfReview?.jobs }));
  // The Collections sources' browsing side: which sources there are, and a search page of one.
  app.route("/api", collectionsRoutes());
  app.route("/api/ai", aiRoutes({ llm: deps.llm, accounts: deps.accounts }));

  // Unknown API paths answer in JSON, never with the web app's HTML.
  app.all("/api/*", (c) => apiError(c, 404, "not_found", "There is nothing at this address."));

  if (deps.webRoot) {
    const indexPath = join(deps.webRoot, "index.html");
    // Each file the build writes into /assets/ has a hash of its content in its name, so a browser keeps it for good
    // and never asks again. The app shell names the current ones, so it is checked on every visit: a reader gets an
    // update the next time they open DeepRead, never an old shell asking for files that are gone.
    app.use("/*", async (c, next) => {
      await next();
      if (c.res.status !== 200) return;
      if (c.req.path.startsWith("/assets/")) c.header("Cache-Control", "public, max-age=31536000, immutable");
      // The service worker and the manifest, like the shell, are asked for afresh, so a deploy is noticed.
      else if (c.req.path === "/sw.js" || c.req.path === "/manifest.webmanifest" || c.res.headers.get("Content-Type")?.startsWith("text/html")) c.header("Cache-Control", "no-cache");
    });
    // Text files go out as the brotli or gzip copy the build wrote beside them (vite.config.ts), to browsers that take it.
    app.use("/*", serveStatic({ root: deps.webRoot, precompressed: true }));
    // Client-side routes fall back to the app shell; a missing file (/assets/x.js) must stay a real 404.
    app.get("*", (c, next) =>
      /\.[a-z0-9]+$/i.test(c.req.path) ? next() : serveStatic({ path: indexPath, precompressed: true })(c, next),
    );
  }

  app.onError((error, c) => {
    if (error instanceof HTTPException) return error.getResponse();
    // The profile was removed while this request was under way (profiles.ts closed its library): there is no one to
    // read as any more, which is what the reader is told for any other request from a removed profile.
    if (error instanceof LibraryClosedError) return signInRequired(c);
    console.error("unhandled error:", error);
    return apiError(c, 500, "internal", "Something went wrong on our side. Please try again.");
  });
  app.notFound((c) => apiError(c, 404, "not_found", "There is nothing at this address."));

  return app;
}
