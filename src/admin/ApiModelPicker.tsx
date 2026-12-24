import { useEffect, useId, useRef, useState } from "react";
import { Plus } from "lucide-react";
import type { ApiServiceView, OpenRouterModel } from "../../shared/types.ts";
import { makerOf, plainModelName } from "../../shared/modelMakers.ts";
import { api } from "../api.ts";
import { reason } from "./profileText.ts";

type Props = {
  service: ApiServiceView;
  /** The model being added now, or null. */
  adding: string | null;
  disabled: boolean;
  /** Resolves with whether it was added. */
  onAdd: (modelId: string) => Promise<boolean>;
  onClose: () => void;
};

/** How many of a service's models are shown at once: OpenRouter alone has hundreds, and typing narrows them. */
const MOST_SHOWN = 40;

const price = (one: OpenRouterModel): string => (one.free ? "Free" : one.promptPerMillion !== null ? `$${one.promptPerMillion} per million tokens in` : "");

/**
 * Picks models of one service: from the list the service gives, narrowed by typing, or by a model's own name typed in
 * full, for one the service does not list. It stays open, so several can be added one after the other.
 */
export function ApiModelPicker({ service, adding, disabled, onAdd, onClose }: Props) {
  const id = useId();
  const [typed, setTyped] = useState("");
  const [listed, setListed] = useState<OpenRouterModel[] | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const box = useRef<HTMLDivElement>(null);

  // The list comes under the field, which may stand at the foot of the window.
  const ready = listed !== null;
  useEffect(() => {
    if (ready) box.current?.scrollIntoView({ block: "nearest" });
  }, [ready]);

  useEffect(() => {
    let current = true;
    api
      .apiModelList(service.id)
      .then((found) => current && setListed(found))
      .catch((err: unknown) => {
        if (!current) return;
        setListed([]);
        setProblem(reason(err, "The list of models could not be loaded."));
      });
    return () => {
      current = false;
    };
  }, [service.id]);

  const query = typed.trim();
  const words = query.toLowerCase().split(/\s+/);
  const has = (modelId: string) => service.models.some((model) => model.id === modelId);
  const found = (listed ?? []).filter((one) => !has(one.id) && words.every((word) => `${one.name} ${one.id}`.toLowerCase().includes(word)));
  // A name that is on no list: the admin knows their service better than its list does.
  const own = query !== "" && !has(query) && !listed?.some((one) => one.id === query);

  async function add(modelId: string) {
    input.current?.focus();
    // A name that was refused stays, to be put right.
    if (await onAdd(modelId)) setTyped("");
  }

  return (
    <div
      ref={box}
      className="api-picker"
      role="group"
      aria-label={`Add a model from ${service.name}`}
      onKeyDown={(event) => {
        if (event.key === "Escape") onClose();
      }}
    >
      <form
        className="api-edit"
        onSubmit={(event) => {
          event.preventDefault();
          if (disabled || query === "") return;
          // Enter takes the one model left, or the name as typed when the list has nothing like it.
          if (found.length === 1) void add(found[0]!.id);
          else if (found.some((one) => one.id === query) || (own && found.length === 0)) void add(query);
        }}
      >
        <label htmlFor={`${id}-model`} className="visually-hidden">
          Find a model, or type its name
        </label>
        <input
          ref={input}
          id={`${id}-model`}
          value={typed}
          autoComplete="off"
          spellCheck={false}
          autoFocus
          placeholder="Find or type a model"
          onChange={(event) => setTyped(event.target.value)}
        />
        <button type="button" className="quiet-button" onClick={onClose}>
          Done
        </button>
      </form>
      <p className="admin-hint api-picker-state" role="status">
        {listed === null ? "Looking at what this service has..." : problem ? `${problem} You can still type a model's name.` : ""}
      </p>
      <ul className="api-picker-list">
        {own && (
          <li>
            <button type="button" className="api-picker-own" disabled={disabled} onClick={() => void add(query)}>
              <span>
                Add <b>{query}</b> as typed
                <small>For a model of your own, or one this service does not list</small>
              </span>
              {adding === query ? <span className="api-picker-adding">Asking it...</span> : <Plus size={18} aria-hidden />}
            </button>
          </li>
        )}
        {found.slice(0, MOST_SHOWN).map((one) => (
          <li key={one.id}>
            <button type="button" disabled={disabled} onClick={() => void add(one.id)}>
              <span>
                {one.name === one.id ? plainModelName(one.id) : one.name}
                <small>{[makerOf(one.id), one.id, price(one)].filter(Boolean).join(" · ")}</small>
              </span>
              {adding === one.id ? <span className="api-picker-adding">Adding...</span> : <Plus size={18} aria-hidden />}
            </button>
          </li>
        ))}
      </ul>
      {found.length > MOST_SHOWN && <p className="admin-hint">{found.length - MOST_SHOWN} more. Type to narrow the list.</p>}
      {listed !== null && !problem && found.length === 0 && !own && <p className="admin-hint">Every model this service lists is added.</p>}
    </div>
  );
}
