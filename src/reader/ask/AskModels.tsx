import { Check, Plus, X } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, type CSSProperties, type KeyboardEvent, type MouseEvent } from "react";
import type { AskModel, AskModels } from "../../../shared/types.ts";
import type { AnswerName } from "./answers.ts";
import "./ask.css";

export type AskNamesProps = {
  /** The models that answered this question, in the order they were asked. */
  names: AnswerName[];
  shown: number;
  onShow: (at: number) => void;
  /** An answer is coming: the answers hold still until it has. */
  busy: boolean;
  /** Opens the list of models. Left out where none is left to ask. */
  onAnother?: (button: HTMLElement) => void;
};

/** Under a question: who answered it, one name for each answer, and the way to put it to another model. */
export function AskNames({ names, shown, onShow, busy, onAnother }: AskNamesProps) {
  const row = useRef<HTMLDivElement>(null);
  const said = names.map(({ full }) => full).join("\n");
  const more = onAnother !== undefined;
  // The names stand on one line. Where the full ones do not fit it, all of them are said short.
  useLayoutEffect(() => {
    const box = row.current;
    if (!box) return;
    const fit = () => {
      delete box.dataset.brief;
      if (box.scrollWidth > box.clientWidth) box.dataset.brief = "true";
    };
    fit();
    // Also when it first gets a width: a card in a chapter's closed box has none.
    const watch = new ResizeObserver(fit);
    watch.observe(box);
    return () => watch.disconnect();
  }, [said, more]);

  return (
    <div ref={row} className="ask-names" role="group" aria-label="Answers to this question">
      {names.map(({ full, brief }, at) => (
        <button type="button" key={at} className="ask-name" aria-label={full} aria-pressed={at === shown} aria-disabled={busy || undefined} onClick={busy ? undefined : () => onShow(at)}>
          <span className="ask-name-full">{full}</span>
          <span className="ask-name-brief">{brief}</span>
        </button>
      ))}
      {onAnother && (
        <button type="button" className="ask-name ask-another" aria-label="Ask another model" aria-haspopup="dialog" onClick={(event) => onAnother(event.currentTarget)}>
          <Plus size={15} aria-hidden />
          <span className="ask-name-full">{names.length > 1 ? "Another" : "Ask another model"}</span>
          <span className="ask-name-brief">Another</span>
        </button>
      )}
    </div>
  );
}

export type AskModelListProps = {
  models: AskModels;
  title: string;
  foot: string;
  /** The models that answered this question already: there, but not to be picked. */
  answered?: readonly string[];
  /** The model that is picked now, where one is. */
  picked?: string;
  /** What opened the list: it opens beside it, except on a phone, where it is a sheet at the foot of the screen. */
  opener: HTMLElement;
  onPick: (model: AskModel) => void;
  onClose: () => void;
};

/** The room the list keeps from the window's edge and from its opener, in px, and the least height it is opened with. */
const EDGE = 12;
const GAP = 6;
const LEAST = 260;
const WIDEST = 384;
/** The windows in which the list is a sheet, as in ask.css. */
const PHONE = "(max-width: 40rem)";

/** The models by the service they are asked at, in the order the server gives them. */
function byService(models: readonly AskModel[]): { service: string | undefined; models: AskModel[] }[] {
  const groups: { service: string | undefined; models: AskModel[] }[] = [];
  for (const model of models) {
    const group = groups.find((one) => one.service === model.service);
    if (group) group.models.push(model);
    else groups.push({ service: model.service, models: [model] });
  }
  return groups;
}

/** The models the admin offers, to pick one from: each with who makes it, grouped by the service it is asked at. */
export function AskModelList({ models, title, foot, answered = [], picked, opener, onPick, onClose }: AskModelListProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const close = useRef(onClose);
  useEffect(() => {
    close.current = onClose;
  });

  useLayoutEffect(() => {
    const box = dialog.current;
    if (!box) return;
    box.showModal();
    const beside = !window.matchMedia(PHONE).matches;
    if (beside) {
      const at = opener.getBoundingClientRect();
      const card = (opener.closest(".ask") ?? opener).getBoundingClientRect();
      const width = Math.min(WIDEST, window.innerWidth - 2 * EDGE, Math.max(card.width - 2 * EDGE, 280));
      const under = window.innerHeight - at.bottom - GAP - EDGE;
      const over = at.top - GAP - EDGE;
      const below = under >= Math.min(LEAST, box.scrollHeight) || under >= over;
      const place: CSSProperties = {
        width: `${width}px`,
        left: `${Math.max(EDGE, Math.min(at.left, card.right - EDGE - width, window.innerWidth - EDGE - width))}px`,
        maxHeight: `${Math.max(LEAST, below ? under : over)}px`,
        ...(below ? { top: `${at.bottom + GAP}px` } : { bottom: `${window.innerHeight - at.top + GAP}px` }),
      };
      Object.assign(box.style, place);
    }
    (box.querySelector<HTMLElement>("[data-model][aria-pressed='true']") ?? box.querySelector<HTMLElement>("[data-model]:not(:disabled)"))?.focus({ preventScroll: true });
    // Beside its opener, it is in the wrong place once the page or the window moves. A sheet stays where it is.
    const leave = () => beside && close.current();
    window.addEventListener("resize", leave);
    window.addEventListener("scroll", leave, { passive: true });
    return () => {
      window.removeEventListener("resize", leave);
      window.removeEventListener("scroll", leave);
      if (box.open) box.close();
      if (opener.isConnected) opener.focus({ preventScroll: true });
    };
  }, [opener]);

  function outside(event: MouseEvent<HTMLDialogElement>): void {
    const box = event.currentTarget.getBoundingClientRect();
    const out = event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom;
    if (event.target === event.currentTarget && out) onClose();
  }

  /** The arrow keys go from model to model, round the ends. */
  function onKey(event: KeyboardEvent<HTMLDialogElement>): void {
    const step = event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0;
    if (step === 0) return;
    event.preventDefault();
    const rows = [...event.currentTarget.querySelectorAll<HTMLElement>("[data-model]:not(:disabled)")];
    const at = rows.indexOf(document.activeElement as HTMLElement);
    // From the Close button, which is no model: down to the first one, up to the last.
    rows[at < 0 ? (step > 0 ? 0 : rows.length - 1) : (at + step + rows.length) % rows.length]?.focus();
  }

  const groups = byService(models.models);
  return (
    <dialog ref={dialog} className="ask-models" aria-label={title} onCancel={(event) => (event.preventDefault(), onClose())} onClick={outside} onKeyDown={onKey}>
      <header>
        <b>{title}</b>
        <button type="button" className="icon-button" aria-label="Close" onClick={onClose}>
          <X size={16} aria-hidden />
        </button>
      </header>
      <div className="ask-models-list">
        {groups.map((group) => (
          <div role="group" aria-label={group.service} key={group.service ?? ""}>
            {groups.length > 1 && group.service && <p className="ask-models-service" aria-hidden>{group.service}</p>}
            {group.models.map((model) => {
              const done = answered.includes(model.id);
              const on = model.id === picked;
              return (
                <button type="button" key={model.id} data-model disabled={done} aria-pressed={picked === undefined ? undefined : on} onClick={() => onPick(model)}>
                  <span className="ask-model-name">
                    {model.name}
                    {model.maker && <small>{model.maker}</small>}
                  </span>
                  {(done || model.id === models.usual) && <span className="ask-model-tag">{done ? "Answered" : "Usual"}</span>}
                  {on && <Check size={18} aria-hidden />}
                </button>
              );
            })}
          </div>
        ))}
      </div>
      <p className="ask-models-foot">{foot}</p>
    </dialog>
  );
}
