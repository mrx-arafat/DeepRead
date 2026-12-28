import { useId, useState } from "react";
import type { FormEvent, KeyboardEvent } from "react";
import { sharedOf } from "../../shared/apiReach.ts";
import type { AdminProfile, ApiServicePatch, ApiServiceView, OpenRouterTest } from "../../shared/types.ts";
import { makerOf } from "../../shared/modelMakers.ts";
import { ApiModelPicker } from "./ApiModelPicker.tsx";
import { ApiServiceShare } from "./ApiServiceShare.tsx";
import { noKeyText, serviceAt } from "./apiServices.ts";
import { listed } from "./sharing.ts";

type Props = {
  service: ApiServiceView;
  /** The usual model of all services, as "service:model". */
  usual: string | null;
  /** What is open here: the list to add a model from, the service's own settings, or who can use it. */
  open: "models" | "settings" | "share" | null;
  onOpen: (what: "models" | "settings" | "share" | null) => void;
  /** Every profile but the admin's. */
  readers: AdminProfile[];
  onShare: (reader: AdminProfile, on: boolean) => void;
  /** Why the last change to who can use it was not made. */
  shareProblem: string | null;
  /** The name of what the card is doing now (`test-<id>`, `model-<id>`, `service-<id>`), or null. Everything waits for it. */
  busy: string | null;
  /** The last test of a model, said under that model. */
  tested: { id: string; result: OpenRouterTest } | null;
  /** Why the last change to this service was not made. */
  problem: string | null;
  /** Resolves with whether it was done. */
  onChange: (patch: ApiServicePatch, busyWith: string) => Promise<boolean>;
  onRemove: () => void;
  onUsual: (id: string) => void;
  onTest: (id: string) => void;
};

/**
 * One AI service on the admin page: its name, address and key, who can use it, and its models, each offered in Ask or not.
 */
export function ApiServiceItem({ service, usual, open, onOpen, readers, onShare, shareProblem, busy, tested, problem, onChange, onRemove, onUsual, onTest }: Props) {
  const id = useId();
  const [name, setName] = useState(service.name);
  const [apiKey, setApiKey] = useState("");
  const [leaving, setLeaving] = useState(false);
  const known = serviceAt(service.baseUrl);
  const changing = busy !== null;
  const kept = service.models.map(({ id: model, offered }) => ({ id: model, offered }));
  const saving = busy === `service-${service.id}`;

  function show(what: "models" | "settings" | "share" | null) {
    setName(service.name);
    setApiKey("");
    setLeaving(false);
    onOpen(what);
  }

  function save(event: FormEvent) {
    event.preventDefault();
    void onChange({ ...(name.trim() !== service.name && { name: name.trim() }), ...(apiKey.trim() && { apiKey: apiKey.trim() }) }, `service-${service.id}`);
  }

  const escape = (event: KeyboardEvent) => {
    if (event.key === "Escape") show(null);
  };

  const wrong = problem && (
    <p className="inline-error api-card-error" role="alert">
      {problem}
    </p>
  );

  return (
    <li className="api-service">
      <div className="api-service-head">
        <div>
          <h3 id={`${id}-name`}>{service.name}</h3>
          <p className="admin-hint">
            <span className="api-address">{service.baseUrl.replace(/^https?:\/\//, "")}</span>,{" "}
            {service.keySet ? `key ends in ${service.keyHint}${service.keySource === "env" ? " (from .env)" : ""}` : noKeyText(known)}
          </p>
        </div>
        <button type="button" className="quiet-button" disabled={changing} aria-expanded={open === "settings"} aria-describedby={`${id}-name`} onClick={() => show(open === "settings" ? null : "settings")}>
          Change
        </button>
      </div>

      <ApiServiceShare
        service={service}
        usual={usual}
        readers={readers}
        open={open === "share"}
        onToggle={() => show(open === "share" ? null : "share")}
        busy={changing}
        onShare={onShare}
        nameId={`${id}-name`}
        problem={shareProblem}
      />

      {open === "settings" && (
        <form className="api-edit api-service-edit" onSubmit={save} onKeyDown={escape}>
          <div className="shelf-field api-field">
            <label htmlFor={`${id}-readers`}>Name readers see</label>
            <input id={`${id}-readers`} value={name} autoComplete="off" autoFocus onChange={(event) => setName(event.target.value)} />
          </div>
          <div className="shelf-field api-field">
            <label htmlFor={`${id}-key`}>{service.keySet ? "New API key" : "API key"}</label>
            <input
              id={`${id}-key`}
              type="password"
              value={apiKey}
              autoComplete="off"
              placeholder={service.keySet ? `Keep the one ending in ${service.keyHint}` : "Paste the key"}
              onChange={(event) => setApiKey(event.target.value)}
            />
          </div>
          <div className="api-edit-actions">
            <button type="submit" className="button" disabled={changing || name.trim() === "" || (name.trim() === service.name && apiKey.trim() === "")}>
              {saving ? "Saving..." : "Save"}
            </button>
            <button type="button" className="quiet-button" onClick={() => show(null)}>
              Cancel
            </button>
            {service.keySource === "admin" && (
              <button type="button" className="quiet-button" disabled={changing} onClick={() => void onChange({ apiKey: null }, `service-${service.id}`)}>
                Remove key
              </button>
            )}
          </div>
          {wrong}
          <div className="api-leave">
            {leaving ? (
              <>
                <p>
                  Take {service.name} away? Its key and its {service.models.length === 1 ? "model" : `${service.models.length} models`} go with it. Answers readers saved stay.
                </p>
                <div className="api-edit-actions">
                  <button type="button" className="quiet-button danger" disabled={changing} autoFocus onClick={onRemove}>
                    {busy === `remove-${service.id}` ? "Taking away..." : "Take it away"}
                  </button>
                  <button type="button" className="quiet-button" onClick={() => setLeaving(false)}>
                    Keep it
                  </button>
                </div>
              </>
            ) : (
              <button type="button" className="link-button danger" disabled={changing} onClick={() => setLeaving(true)}>
                Take this service away
              </button>
            )}
          </div>
        </form>
      )}

      {service.models.length > 0 && (
        <>
          <p className="api-models-head" aria-hidden>
            <span>Model</span>
            <span>In Ask</span>
          </p>
          <ul className="api-models" aria-label={`Models of ${service.name}`}>
            {service.models.map((model) => {
              const full = `${service.id}:${model.id}`;
              const isUsual = full === usual;
              const maker = makerOf(model.id);
              // Off in Ask it is private: only the readers it was chosen for have it.
              const given = isUsual || model.offered ? [] : readers.filter((reader) => sharedOf(reader.aiServices, service.id)?.includes(model.id));
              return (
                <li key={model.id} className="api-model">
                  <div>
                    <p className="api-model-title">
                      {model.name}
                      {isUsual && <span className="api-choice-tag">Usual model</span>}
                    </p>
                    <p className="admin-hint">
                      {maker ? `${maker}, ` : ""}
                      <span className="api-address">{model.id}</span>
                    </p>
                    {given.length > 0 && <p className="admin-hint">Private, given to {listed(given.map((reader) => reader.name))}.</p>}
                    <p className="api-model-actions">
                      <button type="button" className="link-button" disabled={changing} aria-label={`Test ${model.name}`} onClick={() => onTest(full)}>
                        {busy === `test-${full}` ? "Testing..." : "Test"}
                      </button>
                      {!isUsual && (
                        <>
                          <button type="button" className="link-button" disabled={changing} aria-label={`Make ${model.name} the usual model`} onClick={() => onUsual(full)}>
                            Make usual
                          </button>
                          <button
                            type="button"
                            className="link-button"
                            disabled={changing}
                            aria-label={`Remove ${model.name}`}
                            onClick={() => void onChange({ models: kept.filter((one) => one.id !== model.id) }, `model-${full}`)}
                          >
                            Remove
                          </button>
                        </>
                      )}
                    </p>
                    <p className="api-model-tested" role="status" data-bad={(tested?.id === full && !tested.result.ok) || undefined}>
                      {tested?.id === full ? (tested.result.ok ? `Works. It answered in ${(tested.result.ms / 1000).toFixed(1)} s.` : tested.result.message) : ""}
                    </p>
                  </div>
                  <button
                    type="button"
                    className="switch"
                    role="switch"
                    aria-checked={isUsual || model.offered}
                    aria-label={isUsual ? `${model.name} is the usual model, so it is always in Ask` : `Offer ${model.name} in Ask`}
                    title={isUsual ? "The usual model is always in Ask" : undefined}
                    aria-disabled={isUsual || undefined}
                    disabled={changing}
                    onClick={
                      isUsual ? undefined : () => void onChange({ models: kept.map((one) => (one.id === model.id ? { ...one, offered: !one.offered } : one)) }, `model-${full}`)
                    }
                  >
                    <span className="switch-track" aria-hidden />
                  </button>
                </li>
              );
            })}
          </ul>
        </>
      )}

      {open !== "settings" && wrong}
      {open === "models" ? (
        <ApiModelPicker
          service={service}
          adding={busy?.startsWith(`add-${service.id}:`) ? busy.slice(`add-${service.id}:`.length) : null}
          disabled={changing}
          onAdd={(model) => onChange({ models: [...kept, { id: model, offered: true }] }, `add-${service.id}:${model}`)}
          onClose={() => show(null)}
        />
      ) : (
        <button type="button" className="quiet-button api-more-models" disabled={changing} onClick={() => show("models")}>
          Add a model
        </button>
      )}
      {service.models.length === 0 && open !== "models" && <p className="admin-hint">No model yet, so nothing here can answer.</p>}
    </li>
  );
}
