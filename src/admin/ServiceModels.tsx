// Which models of one AI service a reader gets: every one on offer, or only those ticked here.
import { useId, useRef, useState } from "react";
import type { ApiServiceView } from "../../shared/types.ts";

type Choice = "all" | readonly string[];

type Props = {
  /** The reader's name. */
  name: string;
  service: ApiServiceView;
  /** The usual model of all services, as "service:model". */
  usual: string | null;
  /** What the reader has of this service now (sharedOf). */
  shared: Choice | null;
  /** Something else in the window is being saved. */
  busy: boolean;
  /** Keeps the choice, an empty one being nothing of this service, and says so itself when it cannot. */
  onChoose: (models: Choice) => Promise<void>;
};

/**
 * Applied at once, like the switches around it. "Only these" gives and takes nothing by itself, the first tick does, so a
 * reader never has more or less for a moment than the admin meant. Ticks can come faster than they are kept: each shows at
 * once, and they are kept one after another, so the last one is what stays.
 */
export function ServiceModels({ name, service, usual, shared, busy, onChoose }: Props) {
  const id = useId();
  const wanted = useRef<Choice | null>(null);
  const [showing, setShowing] = useState<Choice | null>(null);
  /** The admin wants to choose, and has ticked nothing yet: the reader still has every model on offer. */
  const [choosing, setChoosing] = useState(false);
  /** What was ticked when the admin went to every model: "Only these" brings it back, so a slip costs nothing. */
  const before = useRef<readonly string[]>([]);

  const now = showing ?? shared;
  const all = now === "all" && !choosing;
  // A model that was taken away since is left out of what is kept next.
  const ticked = now === null || now === "all" ? [] : service.models.filter((model) => now.includes(model.id)).map((model) => model.id);
  const onOffer = service.models.some((model) => model.offered || `${service.id}:${model.id}` === usual);

  async function choose(choice: Choice): Promise<void> {
    const keeping = wanted.current !== null;
    if (busy && !keeping) return;
    setChoosing(false);
    wanted.current = choice;
    setShowing(choice);
    if (keeping) return;
    let kept: Choice;
    do {
      kept = wanted.current;
      await onChoose(kept);
    } while (wanted.current !== kept);
    wanted.current = null;
    setShowing(null);
  }

  function chooseAll(): void {
    if (now === "all") return setChoosing(false);
    before.current = ticked;
    void choose("all");
  }

  function chooseOnly(): void {
    if (before.current.length === 0) return setChoosing(true);
    void choose(before.current);
    before.current = [];
  }

  const tick = (model: string) => void choose(ticked.includes(model) ? ticked.filter((one) => one !== model) : [...ticked, model]);

  const hint = all
    ? "A model you add later is included once it is on offer."
    : now === "all"
      ? `${name} keeps every model on offer until you tick one.`
      : ticked.length === 0
        ? `Tick what ${name} gets. Until then ${name} has nothing from ${service.name}.`
        : `${name} gets these and no other. A model you add later is not given until you tick it.`;

  return (
    <fieldset className="access-models" aria-describedby={`${id}-hint`}>
      <legend className="visually-hidden">
        Models of {service.name} for {name}
      </legend>
      <label className="access-model" data-off={!onOffer || undefined}>
        <input type="radio" name={id} checked={all} disabled={!onOffer} onChange={chooseAll} />
        <span>All models on offer{!onOffer && <span className="access-model-note">None is on offer now</span>}</span>
      </label>
      <label className="access-model">
        <input type="radio" name={id} checked={!all} onChange={chooseOnly} />
        <span>Only these</span>
      </label>
      {!all && (
        <ul className="access-model-list">
          {service.models.map((model) => {
            const isUsual = `${service.id}:${model.id}` === usual;
            return (
              <li key={model.id}>
                <label className="access-model">
                  <input type="checkbox" checked={ticked.includes(model.id)} onChange={() => tick(model.id)} />
                  <span>
                    {model.name}
                    {isUsual ? (
                      <span className="access-model-note">Your usual model</span>
                    ) : (
                      !model.offered && <span className="access-model-note">Private: only if you tick it</span>
                    )}
                  </span>
                </label>
              </li>
            );
          })}
        </ul>
      )}
      <p id={`${id}-hint`} className="access-model-hint">
        {hint}
      </p>
    </fieldset>
  );
}
