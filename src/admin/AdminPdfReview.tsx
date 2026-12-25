import { useEffect, useId, useRef, useState } from "react";
import type { KeyboardEvent, RefObject, SubmitEvent } from "react";
import { Check, TriangleAlert } from "lucide-react";
import type { ReviewSettingsPatch, ReviewSettingsView, ReviewSource } from "../../shared/pdf-review.ts";
import type { AdminProfile, ApiServiceView } from "../../shared/types.ts";
import { api } from "../api.ts";
import { Avatar } from "../profiles/Avatar.tsx";
import { lastCheckText, reviewChip } from "./pdfReviewText.ts";
import { reason } from "./profileText.ts";
import "./pdf-review.css";

type Props = {
  profiles: AdminProfile[];
  /**
   * The AI services, or null while they are looked up. The card reads its settings again when they change, as a model that
   * is gone is no longer used.
   */
  services: ApiServiceView[] | null;
  /** Why the services could not be loaded. */
  servicesProblem: string | null;
  /** Says aloud what was just done, for a screen reader. */
  onAnnounce: (message: string) => void;
};

/** What goes wrong is said where it was asked for: this is the name of that place, and of the work being done there. */
const modelKey = ({ service, model }: ReviewSource) => `model:${service}/${model}`;

/**
 * PDF review, as a card on the admin's page like the AI services': which model looks at the pages (picked from those
 * services, and tried as it is picked), whether new PDFs are checked, whose, how many pages of a book, and how the last
 * check went. Every change is applied at once.
 */
export function AdminPdfReview({ profiles, services, servicesProblem, onAnnounce }: Props) {
  const id = useId();
  const [settings, setSettings] = useState<ReviewSettingsView | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [busy, setBusy] = useState<string | null>(null);
  const [failed, setFailed] = useState<{ at: string; message: string } | null>(null);
  const [open, setOpen] = useState<"models" | "pages" | null>(null);
  const [pages, setPages] = useState("");
  // The model in use has just read the sample page.
  const [read, setRead] = useState(false);
  const modelButton = useRef<HTMLButtonElement>(null);
  const pagesButton = useRef<HTMLButtonElement>(null);
  const picker = useRef<HTMLDivElement>(null);
  // A read of the settings that a change made here has overtaken is dropped.
  const writing = useRef(false);
  const writes = useRef(0);

  useEffect(() => {
    let current = true;
    const before = writes.current;
    setLoadError(null);
    api.adminPdfReview().then(
      (found) => current && !writing.current && before === writes.current && setSettings(found),
      (err: unknown) => current && setLoadError(reason(err, "PDF review could not be loaded.")),
    );
    return () => {
      current = false;
    };
  }, [attempt, services]);

  /** Does one piece of work at a time. */
  async function run(at: string, work: () => Promise<void>) {
    if (busy !== null) return;
    setBusy(at);
    setFailed(null);
    try {
      await work();
    } catch (err) {
      setFailed({ at, message: reason(err, "That could not be done. Please try again.") });
    } finally {
      setBusy(null);
    }
  }

  /** A request that changes the settings. */
  async function write<T>(request: () => Promise<T>): Promise<T> {
    writing.current = true;
    try {
      return await request();
    } finally {
      writing.current = false;
      writes.current += 1;
    }
  }

  /** Shows a change at once, and puts back what was there if the server does not keep it. */
  function save(at: string, patch: ReviewSettingsPatch, said: string, then?: () => void) {
    const before = settings;
    if (before === null) return;
    void run(at, async () => {
      setSettings({ ...before, ...patch });
      try {
        setSettings(await write(() => api.savePdfReview(patch)));
      } catch (err) {
        setSettings(before);
        // Read again: the AI services may have changed while this was on its way.
        setAttempt((n) => n + 1);
        throw err;
      }
      onAnnounce(said);
      then?.();
    });
  }

  /** Tries a model on a sample page. The server keeps it only if it can read it. */
  function choose(source: ReviewSource, name: string) {
    void run(modelKey(source), async () => {
      setRead(false);
      onAnnounce("Reading a sample page...");
      const { test, settings: now } = await write(() => api.choosePdfReviewModel(source));
      setSettings(now);
      if (!test.ok) throw new Error(test.message);
      setRead(true);
      // The list goes, so focus goes back to the button that opened it, unless the admin has since moved elsewhere.
      if (picker.current?.contains(document.activeElement)) modelButton.current?.focus();
      setOpen((was) => (was === "models" ? null : was));
      onAnnounce(`${name} read the sample page and is now the model in use.`);
    });
  }

  function testAgain() {
    void run("test", async () => {
      setRead(false);
      onAnnounce("Reading a sample page...");
      const result = await api.testPdfReview();
      if (!result.ok) throw new Error(result.message);
      setRead(true);
      // Read again: a failure the server held against this model is over.
      setAttempt((n) => n + 1);
      onAnnounce("It read the sample page.");
    });
  }

  /** Opens one thing on the card, or shuts it. What went wrong before is over. */
  function show(what: typeof open) {
    setFailed(null);
    setOpen(what);
  }

  function escape(event: KeyboardEvent, what: "models" | "pages", button: RefObject<HTMLButtonElement | null>) {
    if (event.key !== "Escape" || open !== what) return;
    show(null);
    button.current?.focus();
  }

  const source = settings?.source ?? null;
  const service = services?.find((one) => one.id === source?.service);
  const model = service?.models.find((one) => one.id === source?.model);
  const legacy = source ? null : (settings?.legacy ?? null);
  // A model was chosen and its service no longer lists it.
  const gone = source !== null && services !== null && !model;
  const inUse = source
    ? gone
      ? null
      : services === null
        ? { name: "The model chosen before", where: servicesProblem ?? "Looking for your AI services..." }
        : { name: model!.name, where: `at ${service!.name}` }
    : legacy && { name: legacy.model, where: `at ${legacy.baseUrl.replace(/^https?:\/\//, "")}, set here before` };
  // A failed test is said on the model's own line. So is a try that failed after its list was shut, under that model's name.
  const tried = services
    ?.flatMap((one) => one.models.map((each) => ({ key: modelKey({ service: one.id, model: each.id }), name: each.name })))
    .find((each) => each.key === failed?.at);
  const modelProblem = failed?.at === "test" ? failed.message : tried && open !== "models" ? `${tried.name}: ${failed!.message}` : null;
  const failedAt = (at: string) =>
    failed?.at === at && (
      <p className="inline-error pdf-line" role="alert">
        {failed.message}
      </p>
    );

  // The admin first: their own PDFs are the place to start.
  const people = [...profiles].sort((a, b) => Number(b.admin) - Number(a.admin));
  // Judged against the profiles there are: a deleted one may still be on the list.
  const chosen = settings ? people.filter((person) => settings.profiles.includes(person.id)) : [];
  // Where the pages are sent, by the service's name.
  const sentTo = source ? (gone ? null : service?.name) : legacy?.baseUrl.replace(/^https?:\/\//, "").replace(/\/.*$/, "");

  function toggle() {
    if (!settings) return;
    const on = !settings.enabled;
    const admin = people.find((person) => person.admin);
    // The number field goes with the setting: it must not come back and take focus when the switch is put on again.
    if (!on && open === "pages") setOpen(null);
    // Turned on with nobody chosen it would check nothing, so the admin's own profile is chosen with it.
    save("enabled", { enabled: on, ...(on && chosen.length === 0 && admin && { profiles: [admin.id] }) }, on ? "PDF review is on." : "PDF review is off.");
  }

  function checkPerson(person: AdminProfile, on: boolean) {
    const others = chosen.filter((one) => one.id !== person.id).map((one) => one.id);
    const whose = person.admin ? "Your" : `${person.name}'s`;
    save(`person:${person.id}`, { profiles: on ? [...others, person.id] : others }, on ? `${whose} PDFs are checked.` : `${whose} PDFs are no longer checked.`);
  }

  function savePages(event: SubmitEvent) {
    event.preventDefault();
    const maxPages = Number(pages);
    if (busy !== null || !settings || maxPages === settings.maxPages) return;
    save("pages", { maxPages }, pagesText(maxPages), () => {
      setOpen(null);
      pagesButton.current?.focus();
    });
  }

  // How the model in use is, in one line.
  // A try whose list has been shut is still said to be going on.
  const trying = busy === "test" || (open !== "models" && busy?.startsWith("model:"));
  const last = settings?.enabled ? settings.last : null;
  const lastText = last && lastCheckText(last, profiles.find((person) => person.id === last.owner));
  const lastFailed = last !== null && last.problem !== null;
  const state = trying ? "testing" : !settings?.ready ? "stuck" : read ? "read" : lastFailed ? "failed" : "ready";
  const chip = settings && reviewChip(settings);
  const blocked = settings !== null && !settings.ready && !settings.enabled;

  return (
    <section id="pdf-review" className="api-card pdf-review" aria-labelledby={`${id}-heading`}>
      <header className="api-card-head">
        <div>
          <h2 id={`${id}-heading`}>PDF review</h2>
          <p className="admin-hint api-card-intro">
            Scans and damaged PDFs come out with wrong letters or mixed-up lines. An AI that can see looks at just those pages after an
            upload and repairs the text.
          </p>
        </div>
        {chip && (
          <div className="api-card-actions">
            <span className="api-chip" data-tone={chip.tone}>
              {chip.label}
            </span>
          </div>
        )}
      </header>

      {!settings && !loadError && <p className="admin-hint api-card-state">Loading PDF review...</p>}
      {!settings && loadError && (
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
          <li className="api-setting" onKeyDown={(event) => escape(event, "models", modelButton)}>
            <div className="api-setting-row">
              <div>
                <h3 id={`${id}-model`}>Checked by</h3>
                {inUse ? (
                  <>
                    <p className="pdf-model-inuse">{inUse.name}</p>
                    <p className="admin-hint">{inUse.where}</p>
                  </>
                ) : (
                  <p className="admin-hint">{gone ? "The model chosen before is no longer there. Choose another." : "No model chosen yet."}</p>
                )}
              </div>
              <div className="api-setting-actions">
                {inUse && settings.ready && (
                  <button type="button" className="quiet-button" aria-disabled={busy !== null || undefined} onClick={testAgain}>
                    Test again
                  </button>
                )}
                {/* One button whatever it says, so focus has somewhere to come back to. */}
                <button
                  ref={modelButton}
                  type="button"
                  className={inUse || open === "models" ? "quiet-button" : "button"}
                  aria-expanded={open === "models"}
                  aria-describedby={`${id}-model`}
                  onClick={() => show(open === "models" ? null : "models")}
                >
                  {open === "models" ? "Close" : inUse ? "Change" : "Choose a model"}
                </button>
              </div>
            </div>
            {modelProblem ? (
              <p key="problem" className="pdf-line" data-tone="warn" role="alert">
                <TriangleAlert size={16} aria-hidden />
                <span>{modelProblem}</span>
              </p>
            ) : (
              // Always here while there is a model, so nothing below moves when what it says changes.
              inUse && (
                <p key="state" className="pdf-line" data-tone={LINE_TONE[state]}>
                  {state === "read" && <Check size={16} aria-hidden />}
                  {(state === "stuck" || state === "failed") && <TriangleAlert size={16} aria-hidden />}
                  <span>
                    {state === "testing"
                      ? "Reading a sample page..."
                      : state === "read"
                        ? "It read the sample page."
                        : state === "ready"
                          ? "Ready to check pages."
                          : state === "failed"
                            ? lastText
                            : service && !service.canAnswer
                              ? `${service.name} has no API key, so nothing can be checked. Add it on the AI services card, or choose another.`
                              : "It cannot be used now. Choose another."}
                  </span>
                </p>
              )
            )}
            {open === "models" && (
              <div ref={picker} className="pdf-models">
                <ModelList services={services} problem={servicesProblem} source={source} busy={busy} failed={failed} onChoose={choose} />
              </div>
            )}
          </li>

          <li className="api-setting">
            <div className="api-setting-row">
              <div>
                <h3 id={`${id}-enabled`}>Check new PDFs</h3>
                <p id={`${id}-enabled-hint`} className="admin-hint">
                  {blocked
                    ? "Choose a model first."
                    : settings.ready
                      ? "Each PDF is checked once, after it is uploaded."
                      : "Nothing is checked until there is a model that works."}
                </p>
              </div>
              {/* aria-disabled, not disabled: keyboard focus must not fall off the switch that was just pressed. */}
              <button
                type="button"
                role="switch"
                className="switch"
                aria-checked={settings.enabled}
                aria-labelledby={`${id}-enabled`}
                aria-describedby={`${id}-enabled-hint`}
                aria-disabled={busy !== null || blocked || undefined}
                data-blocked={blocked || undefined}
                onClick={blocked ? undefined : toggle}
              >
                <span className="switch-track" aria-hidden />
              </button>
            </div>
            {failedAt("enabled")}
          </li>

          {settings.enabled && (
            <>
              <li className="api-setting">
                <h3 id={`${id}-people`}>Whose PDFs</h3>
                <ul className="pdf-people" aria-labelledby={`${id}-people`}>
                  {people.map((person) => {
                    const on = settings.profiles.includes(person.id);
                    return (
                      <li key={person.id} className="share-person">
                        <Avatar profile={person} size={36} />
                        <span className="share-who">
                          <span className="share-name">
                            {person.admin ? (
                              <>
                                You <span className="pdf-aside">({person.name})</span>
                              </>
                            ) : (
                              person.name
                            )}
                          </span>
                          <span className="share-state">{on ? "Checked" : "Not checked"}</span>
                        </span>
                        <button
                          type="button"
                          role="switch"
                          className="switch"
                          aria-checked={on}
                          aria-label={person.admin ? "Check your PDFs" : `Check ${person.name}'s PDFs`}
                          aria-disabled={busy !== null || undefined}
                          onClick={() => checkPerson(person, !on)}
                        >
                          <span className="switch-track" aria-hidden />
                        </button>
                        {failedAt(`person:${person.id}`)}
                      </li>
                    );
                  })}
                </ul>
                {chosen.length === 0 && <p className="admin-hint pdf-note">No one is chosen, so nothing is checked.</p>}
                {sentTo && (
                  <p className="admin-hint pdf-note">
                    Doubtful pages go to {sentTo}.{source && " This does not share the service with anyone."}
                  </p>
                )}
              </li>

              <li className="api-setting" onKeyDown={(event) => escape(event, "pages", pagesButton)}>
                <div className="api-setting-row">
                  <div>
                    <h3 id={`${id}-pages`}>Pages of one book</h3>
                    <p className="admin-hint">{pagesText(settings.maxPages)}</p>
                  </div>
                  <div className="api-setting-actions">
                    <button
                      ref={pagesButton}
                      type="button"
                      className="quiet-button"
                      aria-expanded={open === "pages"}
                      aria-describedby={`${id}-pages`}
                      onClick={() => {
                        setPages(String(settings.maxPages));
                        show(open === "pages" ? null : "pages");
                      }}
                    >
                      Change
                    </button>
                  </div>
                </div>
                {open === "pages" && (
                  <form className="api-edit" onSubmit={savePages}>
                    <label htmlFor={`${id}-limit`} className="visually-hidden">
                      Pages checked in one book
                    </label>
                    <input
                      id={`${id}-limit`}
                      type="number"
                      min={1}
                      max={1000}
                      step={1}
                      required
                      inputMode="numeric"
                      value={pages}
                      autoFocus
                      onChange={(event) => setPages(event.target.value)}
                    />
                    <button type="submit" className="button" aria-disabled={busy !== null || Number(pages) === settings.maxPages || undefined}>
                      {busy === "pages" ? "Saving..." : "Save"}
                    </button>
                    <button
                      type="button"
                      className="quiet-button"
                      onClick={() => {
                        show(null);
                        pagesButton.current?.focus();
                      }}
                    >
                      Cancel
                    </button>
                    <span className="admin-hint">1 to 1000.</span>
                  </form>
                )}
                {failedAt("pages")}
              </li>

              {/* A check that failed is said beside the model, where it can be tested or changed. */}
              {last && !lastFailed && (
                <li className="api-setting">
                  <p className="pdf-line">{lastText}</p>
                </li>
              )}
            </>
          )}
        </ul>
      )}
    </section>
  );
}

/** The look of the line under the model in use. The states that are not here are said plainly. */
const LINE_TONE: Record<string, string | undefined> = { read: "ready", stuck: "warn", failed: "failed" };

const pagesText = (count: number) => `At most ${count} of the doubtful pages of a book ${count === 1 ? "is" : "are"} checked.`;

type ListProps = {
  services: ApiServiceView[] | null;
  problem: string | null;
  /** The model in use. */
  source: ReviewSource | null;
  busy: string | null;
  failed: { at: string; message: string } | null;
  onChoose: (source: ReviewSource, name: string) => void;
};

/**
 * Every model of every AI service, offered in Ask or not. They look like radio buttons but are buttons: pressing one tries
 * it for up to half a minute, which a radio group would do on every arrow key.
 */
function ModelList({ services, problem, source, busy, failed, onChoose }: ListProps) {
  const id = useId();
  if (services === null) return <p className="admin-hint pdf-note">{problem ?? "Looking for your AI services..."}</p>;
  if (services.length === 0) {
    return (
      <p className="admin-hint pdf-note">
        <a href="#api-model">Add an AI service first</a>
      </p>
    );
  }
  return (
    <>
      {services
        .filter((service) => service.models.length > 0)
        .map((service) => (
          <div key={service.id} className="pdf-models-group">
            <p id={`${id}-${service.id}`} className="pdf-models-service">
              {service.name}
            </p>
            {!service.canAnswer && (
              <p id={`${id}-${service.id}-why`} className="admin-hint">
                {service.name} has no API key yet. Add it on the AI services card.
              </p>
            )}
            <ul aria-labelledby={`${id}-${service.id}`}>
              {service.models.map((model) => {
                const choice = { service: service.id, model: model.id };
                const key = modelKey(choice);
                const current = source?.service === service.id && source.model === model.id;
                return (
                  <li key={model.id}>
                    <button
                      type="button"
                      className="pdf-model"
                      aria-current={current || undefined}
                      aria-describedby={service.canAnswer ? undefined : `${id}-${service.id}-why`}
                      aria-disabled={busy !== null || !service.canAnswer || undefined}
                      data-blocked={!service.canAnswer || undefined}
                      onClick={service.canAnswer ? () => onChoose(choice, model.name) : undefined}
                    >
                      <span className="pdf-model-dot" aria-hidden />
                      <span className="pdf-model-words">
                        <span className="pdf-model-name">
                          {model.name}
                          {current && <span className="api-choice-tag">In use</span>}
                        </span>
                        <span className="pdf-model-sub">{busy === key ? "Reading a sample page..." : <span className="api-address">{model.id}</span>}</span>
                      </span>
                    </button>
                    {failed?.at === key && (
                      <p className="inline-error pdf-model-why" role="alert">
                        {failed.message}
                      </p>
                    )}
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      {services.every((service) => service.models.length === 0) && <p className="admin-hint pdf-note">No model yet.</p>}
      <p className="admin-hint pdf-note">
        Not here? Add the model on the <a href="#api-model">AI services card</a>. It can stay out of Ask.
      </p>
    </>
  );
}
