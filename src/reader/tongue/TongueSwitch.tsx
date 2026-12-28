import { useRef } from "react";
import { LANGUAGES, type LangCode } from "../../../shared/types.ts";
import type { PageView } from "./pageView.ts";
import { TONGUES } from "./pageView.ts";
import "./tongue.css";

type Props = {
  view: PageView;
  lang: LangCode;
  /** Held down: the page shows the book's own words until `onUp`. */
  onDown: () => void;
  /** True when that press was a glance, which is over now, and not a change of the page. */
  onUp: () => boolean;
  onPress: () => void;
};

/** Which language the page is in, in the top bar. A press turns the page into the other; holding it is a glance at the original. */
export function TongueSwitch({ view, lang, onDown, onUp, onPress }: Props) {
  const name = LANGUAGES[lang];
  const glanced = useRef(false);
  const says = {
    book: `The page is in English. Press for ${name}.`,
    both: `The page is in English and ${name}. Press for ${name} only.`,
    only: `The page is in ${name}. Press for the English, or hold to glance at it.`,
  }[view];
  return (
    <button
      type="button"
      className="tongue"
      data-view={view}
      aria-label={says}
      title={`${says} (T)`}
      aria-keyshortcuts="t"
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
        if (!skip) onPress();
      }}
    >
      <i aria-hidden />
      <b aria-hidden>En</b>
      <b aria-hidden lang={lang}>{TONGUES[lang].short}</b>
    </button>
  );
}
