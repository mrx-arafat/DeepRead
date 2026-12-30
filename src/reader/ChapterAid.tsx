import { ChevronDown, ChevronUp } from "lucide-react";
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import type { ChapterAidRequest, LangCode } from "../../shared/types.ts";
import { useDeviceTier } from "../deviceTier.ts";
import { trackPanel } from "./panelMax.ts";
import { useCompactReader } from "./readerViewport.ts";
import { RichText } from "./RichText.tsx";
import { useAiStream, type Streamed } from "./useAiStream.ts";

/** The box's own cap, in rem: as in the stylesheet (.aid). */
const CAP_REM = 26;

type BoxProps = {
  title: string;
  /** Short, so that, before it is asked for, the aid fits on one line beside its title, even on a phone. */
  action: string;
  /** The same once it is there and closed. */
  reopen: string;
  asked: boolean;
  onAsk: () => void;
  /** Part of the page, like an answer on a phone (NoteCard): no box that scrolls inside a page that scrolls. */
  inline: boolean;
  busy: boolean;
  /** Open from the start: it was open when its chapter was last on the page. */
  opened?: boolean;
  onOpen?: (open: boolean) => void;
  children: ReactNode;
};

/** The box of a chapter's companion: one slim line until the reader asks, then its answer under its title. */
export function AidBox({ title, action, reopen, asked, onAsk, inline, busy, opened = false, onOpen, children }: BoxProps) {
  const [expanded, setExpanded] = useState(opened);
  const show = (value: boolean) => {
    setExpanded(value);
    onOpen?.(value);
  };
  const open = expanded && asked;
  const panelRef = useRef<HTMLElement>(null);
  const tier = useDeviceTier();
  useLayoutEffect(() => {
    if (!open || inline) return;
    const panel = panelRef.current;
    if (!panel) return;
    // Every open card shares one scroll listener and one pass per frame (panelMax.ts). The light tier follows the window size alone.
    return trackPanel(panel, tier !== "low", CAP_REM);
  }, [inline, open, tier]);

  return (
    <section ref={panelRef} className="aid" aria-label={title} data-closed={!open || undefined} data-inline={inline || undefined}>
      <header className="aid-head">
        <h3 className="aid-title">{title}</h3>
        {!open ? (
          <button
            type="button"
            className="quiet-button aid-ask"
            aria-expanded={false}
            onClick={() => {
              onAsk();
              show(true);
            }}
          >
            <span>{asked ? reopen : action}</span>
            <ChevronDown size={16} aria-hidden />
          </button>
        ) : (
          <button type="button" className="icon-button aid-toggle" aria-label={`Hide ${title}`} aria-expanded={true} onClick={() => show(false)}>
            <ChevronUp size={16} aria-hidden />
          </button>
        )}
      </header>
      {open && (
        <div className="aid-body" aria-live="polite" aria-busy={busy}>
          {children}
        </div>
      )}
    </section>
  );
}

/** What went wrong, and the way to ask again. */
export function AidError({ status, error, retry }: Pick<Streamed<unknown>, "status" | "error" | "retry">) {
  return (
    status === "error" && (
      <p className="inline-error">
        {error}{" "}
        <button type="button" className="link-button" onClick={retry}>
          Try again
        </button>
      </p>
    )
  );
}

/** A preview of the chapter, before it is read. Generated only when asked for. The summary after it is in recap/Recap.tsx. */
export function ChapterPreview({ bookId, chapterId, lang }: { bookId: string; chapterId: string; lang: LangCode }) {
  // Asked in the language picked when the reader opened it: picking another one later must not ask again.
  const [askedIn, setAskedIn] = useState<LangCode | null>(null);
  const request: ChapterAidRequest = { bookId, chapterId, kind: "preview", lang: askedIn ?? lang };
  const answer = useAiStream("/api/ai/chapter", request, askedIn !== null);
  const inline = useCompactReader();
  const writing = answer.status === "loading";

  return (
    <AidBox title="Before you read" action="Get a preview" reopen="Show preview" asked={askedIn !== null} onAsk={() => setAskedIn((value) => value ?? lang)} inline={inline} busy={writing}>
      {answer.text ? <RichText text={answer.text} writing={writing} /> : writing && <p className="aid-wait">Reading the chapter for you...</p>}
      <AidError {...answer} />
    </AidBox>
  );
}
