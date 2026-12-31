import { AlignJustify, AlignLeft, ArrowLeft, AudioWaveform, BookOpen, ChevronRight, Monitor, ScrollText, Settings, X } from "lucide-react";
import { memo, useEffect, useState, type FocusEvent, type ReactNode, type ToggleEvent, useSyncExternalStore } from "react";
import { flushSync } from "react-dom";
import { LANGUAGES, type AiProviderId, type AiStatus, type LangCode } from "../../shared/types.ts";
import { api, OFFLINE } from "../api.ts";
import { refreshDeviceTier, useDeviceTier } from "../deviceTier.ts";
import { FONT_SIZES, setPrefs, type Prefs } from "../prefs.ts";
import { useSession } from "../profiles/session.tsx";
import { BookTranslationModel } from "./BookTranslationModel.tsx";
import { setAiStatus, useReaderKey } from "./aiStatusStore.ts";
import { HANDOFF_TARGET_IDS, HANDOFF_TARGETS, type HandoffTarget } from "./handoff.ts";
import { helperRows } from "./helperState.ts";
import type { Viewer } from "./helperState.ts";
import { checkServerVoice, enableNatural, NATURAL_DOWNLOAD_MB, useNaturalState } from "./natural.ts";
import { aPanel, panelButton, panelOpen } from "./panel.ts";
import { SpeedSettings } from "./speed/SpeedSettings.tsx";
import type { SpeedPanel } from "./speed/useSpeedReading.ts";
import { TONGUES } from "./tongue/pageView.ts";
import { saysReadIn, saysWhose, shownChoice, usualChoice } from "./tongue/bookTongue.ts";
import type { ReadIn } from "./tongue/usePageTongue.ts";
import { keepingPlace } from "./useChapterTranslation.ts";
import { keepingLine } from "./useReadingPosition.ts";

const PANEL = "reading-settings";

type Option<T extends string> = { value: T; label: string; caption?: string; content: ReactNode };

/** One choice out of a few, shown side by side; `iconOnly` keeps the label for screen readers and the tooltip. */
function Choice<T extends string>(props: {
  name: string;
  legend: string;
  value: T;
  options: Option<T>[];
  onChange: (value: T) => void;
  /** The reader pressed the choice that is lit already, which a radio button says nothing about. */
  onAgain?: (value: T) => void;
  iconOnly?: boolean;
  showLabel?: boolean;
  className?: string;
  disabled?: boolean;
  /** One line under the choices. */
  hint?: string;
}) {
  return (
    <fieldset className="settings-group" disabled={props.disabled} aria-describedby={props.hint ? `${PANEL}-${props.name}-hint` : undefined}>
      <legend className="settings-label">{props.legend}</legend>
      <div className={`segmented ${props.className ?? ""}`}>
        {props.options.map((option) => (
          <label key={option.value} title={props.iconOnly ? option.label : undefined}>
            <input
              type="radio"
              name={`${PANEL}-${props.name}`}
              value={option.value}
              aria-label={option.label}
              checked={props.value === option.value}
              onChange={() => props.onChange(option.value)}
              onClick={props.onAgain && props.value === option.value ? () => props.onAgain?.(option.value) : undefined}
            />
            {option.content}
            {props.showLabel && <span className="choice-caption">{option.caption ?? option.label}</span>}
            {props.iconOnly ? <span className="visually-hidden">{option.label}</span> : null}
          </label>
        ))}
      </div>
      {props.hint && <p id={`${PANEL}-${props.name}-hint`} className="settings-hint">{props.hint}</p>}
    </fieldset>
  );
}

/** Three lines as far apart as the line spacing they stand for. */
function SpacingIcon({ gap }: { gap: number }) {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden>
      {[-gap, 0, gap].map((dy) => (
        <path key={dy} d={`M5 ${12 + dy}h14`} />
      ))}
    </svg>
  );
}

/** A page with its lines as wide as the margins leave them. */
function MarginsIcon({ inset }: { inset: number }) {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" aria-hidden>
      <rect x="3" y="3" width="18" height="18" rx="2" />
      {[8.5, 12, 15.5].map((y) => (
        <path key={y} d={`M${3 + inset} ${y}H${21 - inset}`} />
      ))}
    </svg>
  );
}

const THEME_OPTIONS: Option<Prefs["theme"]>[] = [
  { value: "light", label: "Light", content: <Swatch label="Light" /> },
  { value: "sepia", label: "Sepia", content: <Swatch label="Sepia" /> },
  { value: "dark", label: "Dark", content: <Swatch label="Dark" /> },
];

/** The page as it would look: its paper, and "Aa" in its ink. */
function Swatch({ label }: { label: string }) {
  return (
    <>
      <span className="swatch-page" aria-hidden>
        Aa
      </span>
      {label}
    </>
  );
}

const FONT_OPTIONS: Option<Prefs["font"]>[] = [
  { value: "serif", label: "Literata", content: <span className="font-sample font-sample-serif">Literata</span> },
  { value: "sans", label: "Atkinson", content: <span className="font-sample font-sample-sans">Atkinson</span> },
];

const SPACING_OPTIONS: Option<Prefs["spacing"]>[] = [
  { value: "tight", label: "Tight line spacing", caption: "Tight", content: <SpacingIcon gap={3.5} /> },
  { value: "normal", label: "Normal line spacing", caption: "Normal", content: <SpacingIcon gap={5} /> },
  { value: "loose", label: "Loose line spacing", caption: "Loose", content: <SpacingIcon gap={6.5} /> },
];

const MARGIN_OPTIONS: Option<Prefs["margins"]>[] = [
  { value: "narrow", label: "Narrow margins", caption: "Narrow", content: <MarginsIcon inset={2.5} /> },
  { value: "normal", label: "Normal margins", caption: "Normal", content: <MarginsIcon inset={4.5} /> },
  { value: "wide", label: "Wide margins", caption: "Wide", content: <MarginsIcon inset={6} /> },
];

const ALIGN_OPTIONS: Option<Prefs["align"]>[] = [
  { value: "left", label: "Align left", content: <AlignLeft size={20} aria-hidden /> },
  { value: "justify", label: "Justify", content: <AlignJustify size={20} aria-hidden /> },
];

const LAYOUT_OPTIONS: Option<Prefs["layout"]>[] = [
  {
    value: "scroll",
    label: "Scroll",
    content: (
      <>
        <ScrollText size={18} aria-hidden /> Scroll
      </>
    ),
  },
  {
    value: "pages",
    label: "Pages",
    content: (
      <>
        <BookOpen size={18} aria-hidden /> Pages
      </>
    ),
  },
];

const VOICE_OPTIONS: Option<Prefs["voice"]>[] = [
  {
    value: "device",
    label: "This device",
    content: (
      <>
        <Monitor size={18} aria-hidden /> This device
      </>
    ),
  },
  {
    value: "natural",
    label: "Natural",
    content: (
      <>
        <AudioWaveform size={18} aria-hidden /> Natural
      </>
    ),
  },
];

/** Who reads aloud, and what the natural voice is doing about it: it is downloaded once, and may not suit this computer. */
function VoiceChoice({ voice }: { voice: Prefs["voice"] }) {
  const natural = useNaturalState();
  const percent = Math.round(natural.progress * 100);
  // Choosing the natural voice is asking for it: it downloads now, with its progress shown here.
  const chooseVoice = (value: Prefs["voice"]) => {
    setPrefs({ voice: value });
    if (value === "natural") void enableNatural();
  };
  // Whether this DeepRead server reads the natural voice: it changes what choosing it means for this device.
  useEffect(() => void checkServerVoice(), []);
  const hint =
    voice === "device"
      ? natural.server
        ? "The voice built into this device. Natural is a more human voice, with nothing to download."
        : `The voice built into this computer. Natural is a more human voice that runs on this computer and works offline once it has downloaded (${NATURAL_DOWNLOAD_MB} MB, once).`
      : natural.status === "ready"
        ? natural.server
          ? "The natural voice, with nothing to download."
          : "The natural voice runs on this device and works offline."
        : natural.status === "downloading"
          ? // Once the file is in (at once, when the browser already has it) the voice still takes a few seconds to start.
            percent < 100
            ? `Downloading the natural voice: ${percent}%. This device's voice reads until it is ready.`
            : "Starting the natural voice. This device's voice reads until it is ready."
          : natural.message
            ? natural.message
            : "The natural voice starts when you press Listen. This device's voice reads until it is ready.";
  return (
    <div className="settings-group">
      <Choice name="voice" legend="Read-aloud voice" value={voice} options={VOICE_OPTIONS} onChange={chooseVoice} />
      <p className="settings-hint" aria-live="polite">
        {hint}
      </p>
    </div>
  );
}

/**
 * A change that reflows the book, made so the line being read stays where it is on screen. Drawn before the line is
 * looked for again: a text size can take the room for two columns away, and the page must stand in one by then.
 */
const reflow = (patch: Partial<Prefs>) => keepingLine(() => flushSync(() => setPrefs(patch)));

const LIGHT_READING_OPTIONS: Option<Prefs["lightReading"]>[] = [
  { value: "auto", label: "Auto", content: "Auto" },
  { value: "on", label: "On", content: "On" },
  { value: "off", label: "Off", content: "Off" },
];

/** Lighter reading for slower phones; Auto says what it chose for this device. Changed through reflow, so the line stays put. */
// Said on the low tier: the browser's find sees only the text that is mounted, so the book's own search covers the rest.
const FIND_HINT = "Your browser's find only searches the text near you; use Find in this book.";

function LightReadingChoice({ value }: { value: Prefs["lightReading"] }) {
  const tier = useDeviceTier();
  const hint =
    value === "off"
      ? "Lighter reading is off."
      : tier === "low"
        ? `${value === "on" ? "Lighter reading is on." : "Auto: lighter reading is on for this phone"} ${FIND_HINT}`
        : tier === "desktop"
          ? "Auto: this computer reads at full detail"
          : "Auto: this phone reads at full detail";
  return (
    <div className="settings-group">
      <Choice
        name="light-reading"
        legend="Light reading for slower phones"
        value={value}
        options={LIGHT_READING_OPTIONS}
        // The tier and the preference change together inside the line-keeping change, so the line is measured before either.
        onChange={(next) =>
          keepingLine(() => {
            refreshDeviceTier({ override: next });
            setPrefs({ lightReading: next });
          })
        }
      />
      <p className="settings-hint" aria-live="polite">
        {hint}
      </p>
    </div>
  );
}

/** Tabbing past a panel closes it, except when returning to its trigger. */
function closeWhenTabbedAway(event: FocusEvent<HTMLElement>) {
  const next = event.relatedTarget;
  if (next && !event.currentTarget.contains(next) && next.getAttribute("popovertarget") !== event.currentTarget.id) {
    event.currentTarget.hidePopover();
  }
}

const SETUP_HELP = "https://github.com/mrx-arafat/DeepRead#ai-helpers";

/**
 * Which AI helper explains words and passages, with every helper shown in the state it is in for this reader: theirs to
 * pick, installed but the admin's to give (with a way to ask), or not there at all. Looked up each time the menu opens: one
 * may have been installed, or given, since. The server decides who may use what; this only shows it.
 */
function AiHelper({ open, viewer }: { open: boolean; viewer: Viewer }) {
  const reader = useReaderKey();
  const [status, setStatus] = useState<AiStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [asking, setAsking] = useState<AiProviderId | null>(null);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    api
      .aiStatus()
      .then((found) => {
        if (cancelled) return;
        setStatus(found);
        setAiStatus(found, reader);
        setError(null);
      })
      .catch((err: Error) => !cancelled && setError(err.message));
    return () => {
      cancelled = true;
    };
  }, [open, reader]);

  async function change(work: () => Promise<AiStatus>) {
    try {
      const next = await work();
      setStatus(next);
      // The selection bar names whose helper answers: it follows a pick at once.
      setAiStatus(next, reader);
      setError(null);
    } catch (err) {
      setError((err as Error).message);
    }
  }

  async function ask(id: AiProviderId) {
    setAsking(id);
    await change(() => api.requestAi(id));
    setAsking(null);
  }

  const rows = status ? helperRows(status, viewer) : [];
  const active = status?.providers.find((provider) => provider.id === status.active);
  const detail = active?.detail ? ` (${active.detail})` : "";
  return (
    <fieldset className="settings-group">
      <legend className="settings-label">AI helper</legend>
      {viewer === "reader" && <p className="settings-hint helper-lead">{status?.owner ?? "The admin"} decides which of these you can use.</p>}
      {status && (
        <ul className="helper-list">
          {rows.map((row) => {
            const usable = row.state === "selected" || row.state === "available";
            return (
              <li key={row.id} className="helper" data-state={row.state}>
                <label className="helper-pick">
                  <input
                    type="radio"
                    name={`${PANEL}-ai`}
                    value={row.id}
                    checked={row.state === "selected"}
                    disabled={!usable}
                    aria-describedby={`${PANEL}-ai-${row.id}`}
                    onChange={() => void change(() => api.chooseAi(row.id))}
                  />
                  <span className="helper-name">{row.name}</span>
                  <span id={`${PANEL}-ai-${row.id}`} className="helper-note">
                    {row.note ?? row.help}
                  </span>
                </label>
                {row.state === "ask" && (
                  <button type="button" className="quiet-button helper-ask" disabled={asking !== null} onClick={() => void ask(row.id)}>
                    {asking === row.id ? "Asking..." : `Ask ${status?.owner ?? "the admin"}`}
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}
      <p className="settings-hint" aria-live="polite">
        {error ? (
          <span className="inline-error">{error}</span>
        ) : !status ? (
          "Looking for AI helpers..."
        ) : active ? (
          viewer === "reader"
            ? status?.owner
              ? `You are using ${status.owner}'s ${active.name}. Sharing is caring.`
              : `${active.name}${detail} answers for you.`
            : `${active.name}${detail} explains words and passages.`
        ) : viewer === "reader" ? (
          // Given one that cannot answer just now, they are not told they have none.
          status.providers.some((provider) => provider.allowed && !provider.installed)
            ? "Your AI helper is not available right now. Reading and listening work without one."
            : rows.some((row) => row.state === "ask")
              ? `You have no AI helper yet. Ask ${status?.owner ?? "the admin"} for one above. Reading and listening work without one.`
              : rows.some((row) => row.state === "asked")
                ? `Asked. ${status?.owner ?? "The admin"} will see it. Reading and listening work meanwhile.`
                : "There is no AI helper here yet. Reading and listening work without one."
        ) : (
          <>
            None yet. Install Claude Code or Codex, or set up an API model; reading and listening work without one.{" "}
            <a href={SETUP_HELP} target="_blank" rel="noreferrer">
              How to set one up
            </a>
          </>
        )}
      </p>
    </fieldset>
  );
}

function watchNetwork(onChange: () => void): () => void {
  window.addEventListener("online", onChange);
  window.addEventListener("offline", onChange);
  return () => {
    window.removeEventListener("online", onChange);
    window.removeEventListener("offline", onChange);
  };
}

/**
 * The language the open book is read in: its own, the reader's under each paragraph or beside it, or the reader's alone.
 * A choice here is kept for this book, and the books the reader has not chosen for follow it. The admin may turn
 * translation off for readers, and then a reader sees the choice greyed out, with why. The page turns with the paragraph
 * the reader is on held still on screen. Side by side is offered where the window has room for two columns
 * (tongue/sideBySide.ts); a book set to it in a narrower one is in Both, which is what the page shows, and says why.
 */
function ReadInChoice({ prefs, readIn, blocked }: { prefs: Prefs; readIn: ReadIn; blocked: boolean }) {
  // Watched, not just read: the network can drop while the panel stays as it was drawn.
  const offline = useSyncExternalStore(watchNetwork, () => globalThis.navigator?.onLine === false, () => false);
  const name = LANGUAGES[prefs.lang];
  const chosen = blocked ? "book" : readIn.value;
  const { value, narrow } = shownChoice(chosen, readIn.room);
  const own = <span lang={prefs.lang} className="read-in-own">{TONGUES[prefs.lang].short}</span>;
  const options: Option<ReadIn["value"]>[] = [
    { value: "book", label: "English", content: <span className="read-in-sample" aria-hidden>En</span> },
    { value: "both", label: "Both", content: <span className="read-in-sample read-in-stack" aria-hidden><span>En</span>{own}</span> },
    ...(readIn.room ? [{ value: "side" as const, label: "Side by side", content: <span className="read-in-sample read-in-beside" aria-hidden>En{own}</span> }] : []),
    { value: "only", label: `${name} only`, content: <span className="read-in-sample" aria-hidden>{own}</span> },
  ];
  const says = `${{
    book: "The book as it was written.",
    both: narrow
      ? `Side by side needs a wider window, so the ${name} stands under the English here. Press Both to keep it so in every window.`
      : `Each paragraph in ${name} under the English.`,
    side: `Each paragraph in ${name} beside the English. In a narrower window it stands under it.`,
    only: `The whole page in ${name}. Press a paragraph to see its English.`,
  }[value]} ${saysWhose(chosen, usualChoice(prefs), name)}`;
  return (
    <Choice name="read-in" legend="Read in" value={value} options={options} onChange={readIn.choose} showLabel className="settings-illustrated" disabled={blocked}
      // Both is lit for a book set side by side in a window too narrow for it: pressing it is how to choose Both itself.
      onAgain={narrow ? () => readIn.choose("both") : undefined}
      // Said here too: the message at the chapter's head is out of sight for a reader part-way down.
      hint={blocked ? "The admin has not turned translation on for you." : value !== "book" && offline ? OFFLINE : says} />
  );
}

/**
 * Appearance, reader preferences and voice setup use separate popovers (panel.ts).
 * The same saved preferences and reflow path apply whichever panel holds a control.
 * `readersTranslate` is whether the admin lets this reader show translations of this book, null until known.
 * Memoized: the reader re-renders as the reading position moves, and these panels change only with their props.
 */
export const ReadingSettings = memo(function ReadingSettings({ label, bookId, prefs, readersTranslate, readIn, readersHandoff, speed }: { /** A name under the Aa, in a phone's dock. */ label?: string; bookId: string; prefs: Prefs; readersTranslate: boolean | null; /** The way the book is read: in English, in both languages or in the reader's own. */ readIn: ReadIn; readersHandoff: boolean | null; /** Starts speed reading from the panel: the same object for as long as the page is open. */ speed: SpeedPanel }) {
  const [open, setOpen] = useState(false);
  const [shown, setShown] = useState(false);
  const { info } = useSession();
  // With profiles, the admin's own profile sees every helper as theirs; a reader sees which the admin has given them.
  const viewer: Viewer = info?.mode === "profiles" ? (info.session?.admin && !info.session.impersonatedBy ? "admin" : "reader") : "single";
  // The server already answers for who is asking, and for this book: the admin is never blocked.
  const translationBlocked = readersTranslate === false;
  const handoffBlocked = readersHandoff === false;
  const handoffName = HANDOFF_TARGETS[prefs.handoff].name;
  // What the open book is read in, as Read in shows it: English too for a reader the admin does not translate for.
  const bookIn = readIn.value;
  return (
    <>
      <button type="button" className={label ? "settings-button" : "icon-button settings-button"} {...panelButton(PANEL)} aria-label="Reading settings" title="Reading settings">
        <span aria-hidden>Aa</span>
        {label && <span>{label}</span>}
      </button>
      <section
        ref={aPanel}
        id={PANEL}
        popover="auto"
        className="popover settings"
        aria-label="Reading settings"
        onBlur={closeWhenTabbedAway}
        onToggle={(event: ToggleEvent<HTMLElement>) => {
          setShown(event.newState === "open");
          returnFocus(event);
        }}
      >
        <PanelHeading title="Appearance" />
        <p className="settings-intro">Make yourself comfortable. Changes save automatically.</p>
        <SpeedSettings mode={prefs.readingMode} pace={prefs.pace} speed={speed} />
        <Choice
          name="theme"
          legend="Theme"
          value={prefs.theme}
          options={THEME_OPTIONS}
          onChange={(theme) => setPrefs({ theme })}
          className="swatches"
        />

        <Choice name="font" legend="Font" value={prefs.font} options={FONT_OPTIONS} onChange={(font) => reflow({ font })} />

        <div className="settings-group" role="group" aria-labelledby={`${PANEL}-size`}>
          <p id={`${PANEL}-size`} className="settings-label">
            Text size <output className="settings-value" aria-live="polite">{prefs.fontSize} px</output>
          </p>
          <div className="size-row">
            <button
              type="button"
              className="text-size"
              aria-label="Smaller text"
              disabled={prefs.fontSize <= FONT_SIZES.min}
              onClick={() => reflow({ fontSize: prefs.fontSize - 1 })}
            >
              A
            </button>
            <input
              type="range"
              className="size-slider"
              aria-label="Text size"
              min={FONT_SIZES.min}
              max={FONT_SIZES.max}
              value={prefs.fontSize}
              aria-valuetext={`${prefs.fontSize} pixels`}
              onChange={(event) => reflow({ fontSize: Number(event.target.value) })}
            />
            <button
              type="button"
              className="text-size text-size-large"
              aria-label="Larger text"
              disabled={prefs.fontSize >= FONT_SIZES.max}
              onClick={() => reflow({ fontSize: prefs.fontSize + 1 })}
            >
              A
            </button>
          </div>
        </div>

        <div className="settings-pair">
          <Choice
            name="spacing"
            legend="Line spacing"
            value={prefs.spacing}
            options={SPACING_OPTIONS}
            onChange={(spacing) => reflow({ spacing })}
            showLabel
            className="settings-illustrated"
          />
          <Choice
            name="margins"
            legend="Margins"
            value={prefs.margins}
            options={MARGIN_OPTIONS}
            onChange={(margins) => reflow({ margins })}
            showLabel
            className="settings-illustrated"
          />
        </div>

        <Choice
          name="align"
          legend="Alignment"
          value={prefs.align}
          options={ALIGN_OPTIONS}
          onChange={(align) => reflow({ align })}
          showLabel
        />

        <Choice name="layout" legend="Layout" value={prefs.layout} options={LAYOUT_OPTIONS} onChange={(layout) => reflow({ layout })} />

        <ReadInChoice prefs={prefs} readIn={readIn} blocked={translationBlocked} />
        {shown && <BookTranslationModel bookId={bookId} place="reader" />}

        <button type="button" className="quiet-button settings-next" aria-label="Reader preferences" onClick={() => switchPanel(PANEL, "reader-preferences")}>
          <Settings size={18} aria-hidden /> Reader preferences <ChevronRight className="settings-chevron" size={16} aria-hidden />
        </button>
      </section>

      <section
        ref={aPanel}
        id="reader-preferences"
        popover="auto"
        className="popover settings"
        aria-label="Reader preferences"
        onBlur={closeWhenTabbedAway}
        onToggle={(event: ToggleEvent<HTMLElement>) => {
          setOpen(event.newState === "open");
          returnFocus(event);
        }}
      >
        <PanelHeading title="Reader preferences" back={PANEL} />

        {/* The label is tied to the switch, so a tap on the words turns it too. */}
        <div className="settings-group settings-switch">
          <label className="settings-label" htmlFor={`${PANEL}-chapter-notes`}>
            End-of-chapter notes
          </label>
          <button
            id={`${PANEL}-chapter-notes`}
            type="button"
            role="switch"
            className="switch"
            aria-checked={prefs.chapterNotes}
            aria-describedby={`${PANEL}-chapter-notes-hint`}
            onClick={() => reflow({ chapterNotes: !prefs.chapterNotes })}
          >
            <span className="switch-track" aria-hidden />
          </button>
          <p id={`${PANEL}-chapter-notes-hint`} className="settings-hint">
            After each chapter: a short line about what you read, the words you kept, and room for a thought.
          </p>
        </div>

        <LightReadingChoice value={prefs.lightReading} />

        <hr className="settings-divider" />

        <div className="settings-group">
          <label className="settings-label" htmlFor={`${PANEL}-lang`}>
            Explain in
          </label>
          <select
            id={`${PANEL}-lang`}
            value={prefs.lang}
            aria-describedby={`${PANEL}-lang-hint`}
            // With translation on, the chapters are asked for again in the new language: the reader's place holds meanwhile.
            onChange={(event) => keepingPlace(() => setPrefs({ lang: event.target.value as LangCode }))}
          >
            {Object.entries(LANGUAGES).map(([code, name]) => (
              <option key={code} value={code}>
                {name}
              </option>
            ))}
          </select>
          {/* Says what the choice changes, and changes with it, so the reader sees it took effect. The book has its own
              choice, Read in, and this says what that is now. */}
          <p id={`${PANEL}-lang-hint`} className="settings-hint">
            Word meanings, explanations and translations come in {LANGUAGES[prefs.lang]}. {saysReadIn(bookIn, LANGUAGES[prefs.lang])}
            {bookIn === "book" && !translationBlocked && " Read in, under Appearance, changes that."}
          </p>
        </div>

        {/* Open in ChatGPT: which outside chat the selection bar's button opens, named after it. */}
        <div className="settings-group">
          <label className="settings-label" htmlFor={`${PANEL}-handoff`}>
            Deep dives open in
          </label>
          <select
            id={`${PANEL}-handoff`}
            value={prefs.handoff}
            aria-describedby={`${PANEL}-handoff-hint`}
            disabled={handoffBlocked}
            onChange={(event) => setPrefs({ handoff: event.target.value as HandoffTarget })}
          >
            {HANDOFF_TARGET_IDS.map((target) => (
              <option key={target} value={target}>
                {HANDOFF_TARGETS[target].name}
              </option>
            ))}
          </select>
          <p id={`${PANEL}-handoff-hint`} className="settings-hint">
            {handoffBlocked
              ? "The admin has turned this off."
              : prefs.handoff === "copy"
                ? "Copy prompt, under More when you select a passage, copies a deep-dive prompt for you to paste into any chat."
                : !HANDOFF_TARGETS[prefs.handoff].open
                  ? `Ask ${handoffName}, under More when you select a passage, copies a deep-dive prompt and opens ${handoffName} for you to paste it. The menu beside it offers the other chats.`
                  : `Ask ${handoffName}, under More when you select a passage, opens it with the passage and a prompt filled in, in your own account there. The prompt is copied too, in case it opens empty. The menu beside it offers the other chats.`}
          </p>
        </div>

        <button type="button" className="quiet-button settings-next" aria-label="Voice settings" onClick={() => switchPanel("reader-preferences", "reading-voice")}>
          <AudioWaveform size={18} aria-hidden /> Voice settings <ChevronRight className="settings-chevron" size={16} aria-hidden />
        </button>

        <AiHelper open={open} viewer={viewer} />
      </section>

      <section ref={aPanel} id="reading-voice" popover="auto" className="popover settings voice-settings" aria-label="Voice settings" onBlur={closeWhenTabbedAway} onToggle={returnFocus}>
        <PanelHeading title="Voice settings" back="reader-preferences" />
        <VoiceChoice voice={prefs.voice} />
      </section>
    </>
  );
});

/** Replace a panel without nesting popovers or moving the book underneath. */
function switchPanel(from: string, to: string): void {
  document.getElementById(from)?.hidePopover();
  const next = document.getElementById(to);
  next?.showPopover();
  next?.querySelector<HTMLElement>("button, input, select")?.focus({ preventScroll: true });
}

/** A replaced panel has no visible trigger; return to Aa when dismissal leaves focus hidden. */
function returnFocus(event: ToggleEvent<HTMLElement>): void {
  if (event.newState !== "closed") return;
  const focus = document.activeElement;
  const panel = focus?.closest("[popover]");
  if (focus === document.body || (panel && !panelOpen(panel))) {
    document.querySelector<HTMLButtonElement>(".settings-button")?.focus({ preventScroll: true });
  }
}

function PanelHeading({ title, back }: { title: string; back?: string }) {
  return (
    <header className="settings-heading">
      {back && <button type="button" className="icon-button" aria-label={back === PANEL ? "Back to appearance" : "Back to reader preferences"} onClick={(event) => switchPanel(event.currentTarget.closest("[popover]")!.id, back)}>
        <ArrowLeft size={18} aria-hidden />
      </button>}
      <h2>{title}</h2>
      <button type="button" className="icon-button" aria-label={`Close ${title.toLowerCase()}`} onClick={(event) => event.currentTarget.closest<HTMLElement>("[popover]")?.hidePopover()}>
        <X size={18} aria-hidden />
      </button>
    </header>
  );
}
