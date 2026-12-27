import { useEffect, useId, useState } from "react";
import { DEFAULT_LANG, LANGUAGES, TRANSLATION_ENGINES } from "../../shared/types.ts";
import type { AdminProfile, AdminTranslationSettings, LangCode, TranslationEngine, TranslationTest } from "../../shared/types.ts";
import { api } from "../api.ts";
import { Avatar } from "../profiles/Avatar.tsx";
import { reason } from "./profileText.ts";
import { isGone, TranslatorSelect } from "./TranslatorSelect.tsx";

const ENGINES: Record<TranslationEngine, { name: string; about: string }> = {
  auto: { name: "Automatic", about: "AI for the people you allow below. Everyone else gets Microsoft, or Google if Microsoft cannot answer, and so does a chapter the AI fails on." },
  ai: { name: "AI only, book-aware", about: "Only AI for the text, and only for the people you allow below: nobody else can translate (code and tables still go to the free services). A chapter can take a few minutes." },
  microsoft: { name: "Microsoft Translator", about: "Every chapter from Microsoft, a paragraph at a time. A book you put to an AI still gets that." },
  google: { name: "Google Translate", about: "Every chapter from Google, a paragraph at a time. A book you put to an AI still gets that." },
};

type Props = { profiles: readonly AdminProfile[]; onProfileChanged: (profile: AdminProfile) => void };

/** Who answered a try, in a sentence. */
const ANSWERED_BY = { ai: "The AI", microsoft: "Microsoft", google: "Google" } as const;

/**
 * Chapter translation, as a card on the admin's page like the API Model's: whether readers may show a chapter in their own
 * language under each paragraph, what translates it (an AI, which reads the book around each paragraph, or a free service),
 * which AI, for whom, and a try of that on one sentence.
 */
export function AdminTranslation({ profiles, onProfileChanged }: Props) {
  const id = useId();
  const [settings, setSettings] = useState<AdminTranslationSettings | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [busy, setBusy] = useState<"enabled" | "engine" | "model" | "person" | "test" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [lang, setLang] = useState<LangCode>(DEFAULT_LANG);
  // The try's answer with the language it was in, which the select may since have moved from.
  const [tried, setTried] = useState<{ lang: LangCode; result: TranslationTest } | null>(null);

  useEffect(() => {
    // `current` drops the answer of a request the admin has already replaced by pressing "Try again".
    let current = true;
    setLoadError(null);
    api
      .adminTranslation()
      .then((found) => current && setSettings(found))
      .catch((err: unknown) => current && setLoadError(reason(err, "The translation settings could not be loaded.")));
    return () => {
      current = false;
    };
  }, [attempt]);

  /** Shows the change at once, and puts back what was there if the server does not keep it. */
  async function change(name: "enabled" | "engine", patch: Partial<Pick<AdminTranslationSettings, "enabled" | "engine">>) {
    if (settings === null || busy !== null) return;
    const before = settings;
    setSettings({ ...settings, ...patch });
    setBusy(name);
    setError(null);
    if (name !== "enabled") setTried(null);
    try {
      setSettings(await api.saveAdminTranslation(patch));
    } catch (err) {
      setSettings(before);
      setError(reason(err, "That could not be saved. Please try again."));
    } finally {
      setBusy(null);
    }
  }

  async function chooseAi(model: string | null): Promise<void> {
    setBusy("model");
    setError(null);
    setTried(null);
    try {
      setSettings(await api.saveAdminTranslation({ model }));
    } catch (err) {
      setError(reason(err, "That could not be saved. Please try again."));
    } finally {
      setBusy(null);
    }
  }

  async function allow(profile: AdminProfile) {
    if (busy !== null) return;
    setBusy("person");
    setError(null);
    try {
      onProfileChanged(await api.updateProfile(profile.id, { aiTranslation: !profile.aiTranslation }));
    } catch (err) {
      setError(reason(err, "That could not be saved. Please try again."));
    } finally {
      setBusy(null);
    }
  }

  async function test() {
    if (busy !== null) return;
    const asked = lang;
    setBusy("test");
    setError(null);
    setTried(null);
    try {
      setTried({ lang: asked, result: await api.testAdminTranslation(asked) });
    } catch (err) {
      setTried({ lang: asked, result: { ok: false, message: reason(err, "The service could not be tried. Please try again.") } });
    } finally {
      setBusy(null);
    }
  }

  const result = tried?.result;
  const readers = profiles.filter((profile) => !profile.admin);
  // Where AI is the only way, "on" is only for the readers it is allowed to.
  const allowed = settings?.engine === "ai" ? readers.filter((reader) => reader.aiTranslation).length : readers.length;
  const onFor = allowed === readers.length ? "On for readers" : allowed === 0 ? "Only you" : `On for ${allowed} of ${readers.length} readers`;
  const free = settings?.engine === "microsoft" || settings?.engine === "google";
  return (
    <section id="chapter-translation" className="api-card" aria-labelledby="chapter-translation-heading">
      <header className="api-card-head">
        <div>
          <h2 id="chapter-translation-heading">Chapter translation</h2>
          <p className="admin-hint api-card-intro">
            Readers can show a whole chapter in their own language, under each paragraph. You decide what translates, and who may
            use AI for it. Each paragraph is translated once and kept with the book for everyone.
          </p>
        </div>
        {settings && (
          <div className="api-card-actions">
            <span className="api-chip" data-tone={settings.enabled && (allowed > 0 || readers.length === 0) ? "ready" : undefined}>
              {settings.enabled ? onFor : "Off for readers"}
            </span>
          </div>
        )}
      </header>

      {error && (
        <p className="inline-error api-card-error" role="alert">
          {error}
        </p>
      )}

      {settings === null && !loadError && <p className="admin-hint api-card-state">Loading the translation settings...</p>}
      {loadError && (
        <div className="library-retry">
          <p className="inline-error" role="alert">
            {loadError}
          </p>
          <button type="button" className="quiet-button" onClick={() => setAttempt((n) => n + 1)}>
            Try again
          </button>
        </div>
      )}

      {settings && (
        <ul className="api-settings">
          <li className="api-setting">
            <div className="api-setting-row">
              <div>
                <h3 id={`${id}-enabled`}>Let readers translate chapters</h3>
                <p id={`${id}-enabled-hint`} className="admin-hint">
                  You can always translate a chapter yourself, on or off.
                </p>
              </div>
              {/* aria-disabled, not disabled, while saving: a disabled control loses the keyboard's focus. */}
              <button
                type="button"
                role="switch"
                className="switch"
                aria-checked={settings.enabled}
                aria-labelledby={`${id}-enabled`}
                aria-describedby={`${id}-enabled-hint`}
                aria-disabled={busy !== null || undefined}
                onClick={() => void change("enabled", { enabled: !settings.enabled })}
              >
                <span className="switch-track" aria-hidden />
              </button>
            </div>
          </li>

          <li className="api-setting">
            <fieldset className="api-choices" aria-describedby={`${id}-engines-note`}>
              <legend>
                <h3>Translated by</h3>
              </legend>
              <div className="api-choice-grid">
                {TRANSLATION_ENGINES.map((engine) => (
                  <div key={engine} className="api-choice">
                    <label className="api-choice-pick">
                      {/* While a choice is saved the others wait; the chosen one keeps the focus it has. */}
                      <input
                        type="radio"
                        name={`${id}-engine`}
                        value={engine}
                        checked={settings.engine === engine}
                        disabled={busy !== null && settings.engine !== engine}
                        aria-labelledby={`${id}-${engine}`}
                        aria-describedby={`${id}-${engine}-about`}
                        onChange={() => void change("engine", { engine })}
                      />
                      <span id={`${id}-${engine}`} className="api-choice-name">
                        {ENGINES[engine].name}
                        {engine === "auto" && <span className="api-choice-tag">Recommended</span>}
                      </span>
                      <span id={`${id}-${engine}-about`} className="api-choice-about">
                        {ENGINES[engine].about}
                      </span>
                    </label>
                  </div>
                ))}
              </div>
            </fieldset>
            <p id={`${id}-engines-note`} className="admin-hint api-choices-note">
              AI is what makes a chapter read like a book: it knows who is speaking to whom and what a word means here. Microsoft and
              Google are free public services that need no account and have no memory of the book. Now and then one is slow or
              refuses, which is why Automatic tries the other.
            </p>
          </li>

          <li className="api-setting">
            <div className="api-setting-row">
              <div>
                <h3 id={`${id}-model`}>Which AI</h3>
                <p id={`${id}-model-hint`} className="admin-hint">
                  {isGone(settings)
                    ? "What you chose is not available now, so the usual AI translates. Choose another."
                    : free
                      ? `Not used while ${ENGINES[settings.engine].name} translates. To put one book to an AI, open it, then Aa, or Edit in its menu in the library.`
                      : "For every book. To choose another for one book, open it, then Aa, or Edit in its menu in the library."}
                </p>
              </div>
              <div className="api-setting-actions translation-ai">
                <TranslatorSelect pick={settings} usual="Usual AI" onChoose={chooseAi} labelledBy={`${id}-model`} describedBy={`${id}-model-hint`} />
              </div>
            </div>
          </li>

          <li className="api-setting">
            <h3 id={`${id}-people`}>Who can use AI translation</h3>
            <p className="admin-hint">
              {readers.length === 0
                ? "Only you so far. Add a profile above, then allow them here."
                : "You always can. Off for everyone else until you turn it on. It runs on your AI, and each request to an API service counts in that person's day."}
            </p>
            {readers.length > 0 && (
              <ul className="api-share-people translation-people" aria-labelledby={`${id}-people`}>
                {readers.map((reader) => (
                  <li key={reader.id} className="share-person">
                    <Avatar profile={reader} size={36} />
                    <span className="share-who">
                      <span className="share-name">{reader.name}</span>
                      <span className="share-state">{reader.aiTranslation ? "Can use it" : "Cannot use it"}</span>
                    </span>
                    <button
                      type="button"
                      role="switch"
                      className="switch"
                      aria-checked={reader.aiTranslation}
                      aria-label={`AI translation for ${reader.name}`}
                      aria-disabled={busy !== null || undefined}
                      onClick={() => void allow(reader)}
                    >
                      <span className="switch-track" aria-hidden />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </li>

          <li className="api-setting">
            <div className="api-setting-row">
              <div>
                <h3>Try it</h3>
                <p className="admin-hint">Translates one sentence with what you chose above.</p>
              </div>
              <div className="api-setting-actions api-try">
                <label htmlFor={`${id}-lang`} className="api-try-label">
                  Into
                </label>
                <select id={`${id}-lang`} value={lang} onChange={(event) => setLang(event.target.value as LangCode)}>
                  {Object.entries(LANGUAGES).map(([code, name]) => (
                    <option key={code} value={code}>
                      {name}
                    </option>
                  ))}
                </select>
                <button type="button" className="quiet-button" aria-disabled={busy !== null || undefined} onClick={() => void test()}>
                  {busy === "test" ? "Translating..." : "Translate"}
                </button>
              </div>
            </div>
            <p className="admin-hint api-test" role="status">
              {result?.ok ? `Works. ${ANSWERED_BY[result.engine]} answered in ${(result.ms / 1000).toFixed(1)} s.` : ""}
            </p>
            {result?.ok && tried && (
              <blockquote className="api-sample">
                <p lang="en">{result.sample}</p>
                <p lang={tried.lang} dir="auto">
                  {result.translation}
                </p>
              </blockquote>
            )}
            {result && !result.ok && (
              <p className="inline-error api-test" role="alert">
                {result.message}
              </p>
            )}
          </li>
        </ul>
      )}
    </section>
  );
}
