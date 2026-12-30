import { useRef, type ReactNode } from "react";
import { LANGUAGES, type LangCode } from "../../../shared/types.ts";
import type { SwitchNote } from "./bookTongue.ts";
import { TONGUES, type PageView } from "./pageView.ts";
import "./tongue.css";

type Props = {
  lang: LangCode;
  /** What the page is read in now: the button for it is the lit one. */
  choice: PageView;
  /** How this book is read in the reader's language, which is what the second button gives: with the English, or alone. */
  way: "both" | "only";
  /** Said in the switch's place while the chapter being read is not in the reader's language. */
  note: SwitchNote | null;
  /** Held down: the page shows the book's own words until `onUp`. */
  onDown: () => void;
  /** True when that press was a glance, which is over now, and not a change of the page. */
  onUp: () => boolean;
  /** A button was pressed. The lit one changes nothing. */
  onChoose: (side: "book" | "own") => void;
};

const NOTES: Record<SwitchNote, string> = { off: "Translation is off", making: "Translating...", none: "Not translated yet" };

/**
 * Which language the page is in, in the top bar: one button for the book's own words, one for the reader's language, and
 * the lit one is what the page shows. Each says what it gives, so with both languages on the page the second shows both.
 * Holding either is a glance at the original.
 */
export function TongueSwitch({ lang, choice, way, note, onDown, onUp, onChoose }: Props) {
  const name = LANGUAGES[lang];
  const glanced = useRef(false);
  const inBook = choice === "book";
  const together = way === "both";
  const button = (side: "book" | "own", lit: boolean, label: string, title: string, face: ReactNode) => (
    <button
      type="button"
      aria-pressed={lit}
      aria-label={label}
      title={title}
      // T turns the page into the other one.
      aria-keyshortcuts={lit ? undefined : "t"}
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        glanced.current = false;
        // The finger may slide off while the page changes under it: the release still comes here.
        event.currentTarget.setPointerCapture(event.pointerId);
        onDown();
      }}
      onPointerUp={() => void (glanced.current = onUp())}
      onPointerCancel={() => void onUp()}
      onContextMenu={(event) => event.preventDefault()}
      onClick={(event) => {
        // A key press or a screen reader clicks with no press before it.
        const skip = glanced.current && event.detail !== 0;
        glanced.current = false;
        if (!skip) onChoose(side);
      }}
    >
      {face}
    </button>
  );
  return (
    <div className="tongue" role="group" aria-label="Page language" data-note={note ?? undefined}>
      {button(
        "book",
        inBook,
        together ? "English only" : "English",
        inBook ? "The page is in English." : `Read in English${together ? " only" : ""} (T). Hold to glance at it.`,
        <b aria-hidden>En</b>,
      )}
      {button(
        "own",
        !inBook,
        together ? `English and ${name}` : name,
        inBook
          ? `Read in ${together ? `English and ${name}` : name} (T)`
          : together ? `The page is in English and ${name}.` : `The page is in ${name}. Hold to glance at the English.`,
        <>
          {together && <b aria-hidden>En</b>}
          <b aria-hidden lang={lang}>{TONGUES[lang].short}</b>
        </>,
      )}
      {/* Always there, so a screen reader hears it as it changes. It lies over the buttons, which keep the box. */}
      <p className="tongue-note" role="status">{note && NOTES[note]}</p>
    </div>
  );
}
