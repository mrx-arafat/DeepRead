import { useId, useRef } from "react";
import type { KeyboardEvent } from "react";
import { Lock } from "lucide-react";
import { sharedOf } from "../../shared/apiReach.ts";
import type { AdminProfile, ApiServiceView } from "../../shared/types.ts";
import { Avatar } from "../profiles/Avatar.tsx";
import { listed, modelsFrom } from "./sharing.ts";

type Props = {
  service: ApiServiceView;
  /** The usual model of all services, as "service:model". */
  usual: string | null;
  /** Every profile but the admin's. */
  readers: AdminProfile[];
  open: boolean;
  onToggle: () => void;
  /** Something on the card is being saved: nothing more is switched until it is done. */
  busy: boolean;
  onShare: (reader: AdminProfile, on: boolean) => void;
  /** The id of the service's name, so the button says what it is about. */
  nameId: string;
  /** Why the last switch was not saved. */
  problem: string | null;
};

/**
 * Who can use one service: a row that says so at a glance (a service is the admin's alone until it is shared), and under it,
 * when opened, a switch for each reader that is applied at once.
 */
export function ApiServiceShare({ service, usual, readers, open, onToggle, busy, onShare, nameId, problem }: Props) {
  const hintId = useId();
  const button = useRef<HTMLButtonElement>(null);
  const shared = readers.filter((reader) => sharedOf(reader.aiServices, service.id) !== null);
  const names = shared.map((reader) => reader.name);
  // A long list of names says two and counts the rest; the faces show up to four.
  const said = names.length > 3 ? [...names.slice(0, 2), `${names.length - 2} more`] : names;
  // Nothing a reader could use yet: it can still be taken back from them, but not shared.
  const blocked =
    modelsFrom({ services: [service], usual }, [service.id]).answers !== null
      ? null
      : !service.canAnswer
        ? "Add its API key before you share this."
        : service.models.length > 0
          ? "No model here is on offer. Switch one on in Ask, or give one person a private model with Change, under Who gets what."
          : "Add a model before you share this.";

  function escape(event: KeyboardEvent) {
    if (event.key !== "Escape" || !open) return;
    onToggle();
    button.current?.focus();
  }

  return (
    <div className="api-share" onKeyDown={escape}>
      <div className="api-share-row">
        <p className="api-share-who">
          {shared.length === 0 ? (
            <Lock size={16} aria-hidden />
          ) : (
            <span className="api-share-faces" aria-hidden>
              {shared.slice(0, 4).map((reader) => (
                <Avatar key={reader.id} profile={reader} size={28} />
              ))}
            </span>
          )}
          <span className="api-share-text">{shared.length === 0 ? "Only you" : `Shared with ${listed(said)}`}</span>
        </p>
        <button ref={button} type="button" className="quiet-button" aria-expanded={open} aria-describedby={nameId} onClick={onToggle}>
          Share
        </button>
      </div>

      {open &&
        (readers.length === 0 ? (
          <p className="admin-hint api-share-hint">Add a profile above, then share this with them.</p>
        ) : (
          <>
            {blocked && (
              <p id={hintId} className="admin-hint api-share-hint">
                {blocked}
              </p>
            )}
            <ul className="api-share-people" aria-label={`Who can use ${service.name}`}>
              {readers.map((reader) => {
                const has = sharedOf(reader.aiServices, service.id);
                const on = has !== null;
                // Only some of its models, by name: none left when the ones chosen were taken away.
                const some = on && has !== "all" ? service.models.filter((model) => has.includes(model.id)).map((model) => model.name) : null;
                const asked = !on && reader.aiRequested.includes("openrouter");
                const stuck = !on && blocked !== null;
                return (
                  <li key={reader.id} className="share-person">
                    <Avatar profile={reader} size={36} />
                    <span className="share-who">
                      <span className="share-name">{reader.name}</span>
                      <span className="share-state" data-asked={asked || undefined}>
                        {asked ? "Asked for an AI service" : !on ? "Cannot use it" : !some ? "Can use it" : some.length > 0 ? `Only ${listed(some)}` : "The model you chose was taken away"}
                      </span>
                    </span>
                    {/* aria-disabled, not disabled: keyboard focus must not fall off the switch that was just pressed. */}
                    <button
                      type="button"
                      role="switch"
                      className="switch"
                      aria-checked={on}
                      aria-label={`Share ${service.name} with ${reader.name}`}
                      aria-describedby={stuck ? hintId : undefined}
                      aria-disabled={busy || stuck || undefined}
                      data-blocked={stuck || undefined}
                      onClick={busy || stuck ? undefined : () => onShare(reader, !on)}
                    >
                      <span className="switch-track" aria-hidden />
                    </button>
                  </li>
                );
              })}
            </ul>
            <p className="admin-hint api-share-hint">They never see your key. Each person&apos;s daily limit counts over all services.</p>
          </>
        ))}

      {problem && (
        <p className="inline-error api-card-error" role="alert">
          {problem}
        </p>
      )}
    </div>
  );
}
