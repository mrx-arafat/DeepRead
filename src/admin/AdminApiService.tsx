import { useId, useRef, useState } from "react";
import type { FormEvent, KeyboardEvent } from "react";
import type { NewApiService } from "../../shared/types.ts";
import { API_SERVICES, cleanAddress, isNearby, sameAddress, serviceAt } from "./apiServices.ts";
import type { ServiceId } from "./apiServices.ts";

type Props = {
  /** The addresses already kept, so the first one offered is a service the admin does not have. */
  taken: string[];
  saving: boolean;
  disabled: boolean;
  onAdd: (service: NewApiService) => void;
  onCancel: () => void;
};

/**
 * One more AI service: one of those DeepRead knows by name, or any address that answers the way OpenAI's API does, with
 * the name readers see and its key. A service on a computer of the admin's is asked by the server, so the admin is told
 * it must reach it from there.
 */
export function AddService({ taken, saving, disabled, onAdd, onCancel }: Props) {
  const id = useId();
  const [choice, setChoice] = useState<ServiceId | "custom">(
    () => API_SERVICES.find((service) => !service.local && !taken.some((address) => sameAddress(address, service.url)))?.id ?? "custom",
  );
  const [custom, setCustom] = useState("");
  // Null until the admin types one: until then it is the service's own name.
  const [typedName, setTypedName] = useState<string | null>(null);
  const [apiKey, setApiKey] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const customInput = useRef<HTMLInputElement>(null);

  const preset = API_SERVICES.find((service) => service.id === choice);
  const address = preset ? preset.url : cleanAddress(custom);
  const name = typedName ?? (preset ? preset.name : address ? serviceAt(address).who : "");
  const nearby = preset ? preset.local : isNearby(custom);
  const nearbyId = `${id}-nearby`;

  function submit(event: FormEvent) {
    event.preventDefault();
    if (address === null) {
      setProblem("That is not an address DeepRead can use. It starts with http:// or https://, for example https://example.com/v1.");
      customInput.current?.focus();
      return;
    }
    onAdd({ name: name.trim() || serviceAt(address).who, baseUrl: address, ...(apiKey.trim() && { apiKey: apiKey.trim() }) });
  }

  function choose(next: ServiceId | "custom") {
    setChoice(next);
    setProblem(null);
  }

  const escape = (event: KeyboardEvent) => {
    if (event.key === "Escape") onCancel();
  };

  return (
    <form className="api-edit api-add" noValidate onSubmit={submit} onKeyDown={escape}>
      <fieldset className="api-choices">
        <legend className="visually-hidden">Service</legend>
        <div className="api-choice-grid">
          {API_SERVICES.map((service) => (
            <div key={service.id} className="api-choice">
              <label className="api-choice-pick">
                <input
                  type="radio"
                  name={`${id}-service`}
                  value={service.id}
                  checked={choice === service.id}
                  autoFocus={choice === service.id}
                  aria-labelledby={`${id}-${service.id}`}
                  aria-describedby={`${id}-${service.id}-about`}
                  onChange={() => choose(service.id)}
                />
                <span id={`${id}-${service.id}`} className="api-choice-name">
                  {service.name}
                </span>
                <span id={`${id}-${service.id}-about`} className="api-choice-about">
                  {service.about}
                </span>
              </label>
            </div>
          ))}
          <div className="api-choice">
            <label className="api-choice-pick">
              <input
                type="radio"
                name={`${id}-service`}
                value="custom"
                checked={choice === "custom"}
                autoFocus={choice === "custom"}
                aria-labelledby={`${id}-custom`}
                aria-describedby={`${id}-custom-about`}
                onChange={() => choose("custom")}
              />
              <span id={`${id}-custom`} className="api-choice-name">
                Custom
              </span>
              <span id={`${id}-custom-about`} className="api-choice-about">
                Any other AI that answers the way OpenAI&apos;s API does, at its own address.
              </span>
            </label>
          </div>
        </div>
      </fieldset>
      {choice === "custom" && (
        <div className="shelf-field api-field api-field-wide">
          <label htmlFor={`${id}-address`}>Address</label>
          <input
            ref={customInput}
            id={`${id}-address`}
            type="url"
            inputMode="url"
            value={custom}
            placeholder="https://example.com/v1"
            autoComplete="off"
            spellCheck={false}
            aria-invalid={problem !== null}
            aria-describedby={[problem ? `${id}-problem` : "", `${id}-address-hint`, nearby ? nearbyId : ""].join(" ").trim()}
            onChange={(event) => {
              setCustom(event.target.value);
              setProblem(null);
            }}
          />
          <p id={`${id}-address-hint`} className="admin-hint">
            The part before /chat/completions.
          </p>
          {problem && (
            <p id={`${id}-problem`} className="inline-error" role="alert">
              {problem}
            </p>
          )}
        </div>
      )}
      <div className="shelf-field api-field">
        <label htmlFor={`${id}-name`}>Name readers see</label>
        <input id={`${id}-name`} value={name} autoComplete="off" onChange={(event) => setTypedName(event.target.value)} />
      </div>
      <div className="shelf-field api-field">
        <label htmlFor={`${id}-key`}>API key{preset?.needsKey ? "" : " (if it asks for one)"}</label>
        <input
          id={`${id}-key`}
          type="password"
          value={apiKey}
          autoComplete="off"
          placeholder={choice === "openrouter" ? "sk-or-..." : "Paste the key"}
          onChange={(event) => setApiKey(event.target.value)}
        />
      </div>
      {nearby && (
        <p id={nearbyId} className="admin-hint api-nearby">
          The server running DeepRead asks this address, not your browser, so the server must be able to reach it. 127.0.0.1
          means that same server.
        </p>
      )}
      <div className="api-edit-actions">
        <button type="submit" className="button" disabled={disabled || (preset?.needsKey === true && apiKey.trim() === "") || (!preset && custom.trim() === "")}>
          {saving ? "Checking..." : "Check and add"}
        </button>
        <button type="button" className="quiet-button" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}
