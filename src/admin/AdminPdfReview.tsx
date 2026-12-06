import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import type { ReviewSettingsView } from "../../shared/pdf-review.ts";
import type { AdminProfile } from "../../shared/types.ts";
import { api } from "../api.ts";
import { reason } from "./profileText.ts";

export function AdminPdfReview({ profiles }: { profiles: AdminProfile[] }) {
  const [form, setForm] = useState<ReviewSettingsView | null>(null);
  const [key, setKey] = useState("");
  const [clearKey, setClearKey] = useState(false);
  const [pending, setPending] = useState<"save" | "test" | null>(null);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [dirty, setDirty] = useState(false);

  useEffect(() => {
    let current = true;
    setError("");
    api.adminPdfReview().then(value => { if (current) setForm(value); },
      err => { if (current) setError(reason(err, "Could not load PDF review settings.")); });
    return () => { current = false; };
  }, [attempt]);

  function change(patch: Partial<ReviewSettingsView>) {
    setDirty(true);
    setMessage("");
    setForm(form => form && { ...form, ...patch });
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!form || pending) return;
    const { keyHint: _hint, ...fields } = form;
    setPending("save");
    setError("");
    setMessage("");
    try {
      const saved = await api.savePdfReview({ ...fields, ...(clearKey ? { apiKey: null } : key ? { apiKey: key } : {}) });
      setForm(saved);
      setKey("");
      setClearKey(false);
      setDirty(false);
      setMessage("PDF review settings saved.");
    } catch (err) {
      setError(reason(err, "Could not save PDF review settings."));
    } finally { setPending(null); }
  }

  async function test() {
    setError("");
    setMessage("");
    setPending("test");
    try {
      const result = await api.testPdfReview();
      if (result.ok) setMessage(result.message);
      else setError(result.message);
    } catch (err) {
      setError(reason(err, "Could not test the endpoint."));
    } finally { setPending(null); }
  }

  return (
    <section id="pdf-review" className="api-card" aria-labelledby="pdf-review-heading">
      <header className="api-card-head"><div>
        <h2 id="pdf-review-heading">PDF review</h2>
        <p className="admin-hint api-card-intro">After import, DeepRead sends flagged pages of selected readers&apos; PDFs to this endpoint to check the text.</p>
      </div></header>
      {error && <p role="alert" className="inline-error">{error}</p>}
      {!form && (error ? <button type="button" className="quiet-button" onClick={() => setAttempt(n => n + 1)}>Try again</button>
        : <p className="admin-hint">Loading settings...</p>)}
      {form && <form onSubmit={save}>
        <fieldset className="api-choices" disabled={pending !== null}>
          <legend className="visually-hidden">PDF review settings</legend>
          <ul className="api-settings">
            <li className="api-setting"><label><input type="checkbox" checked={form.enabled} onChange={e => change({ enabled: e.target.checked })} /> Enable PDF review</label></li>
            <li className="api-setting shelf-field">
              <label htmlFor="review-url">Base URL</label>
              <input id="review-url" type="url" required value={form.baseUrl} onChange={e => change({ baseUrl: e.target.value })} />
              <p className="admin-hint">Use the API address of a local or cloud vision model. Changing the address clears the saved key.</p>
            </li>
            <li className="api-setting shelf-field">
              <label htmlFor="review-key">API key {form.keyHint && <span>(saved key ends in {form.keyHint})</span>}</label>
              <input id="review-key" type="password" autoComplete="new-password" value={key} disabled={clearKey}
                placeholder={form.keyHint ? "Enter a replacement key" : "Optional for a local endpoint"} onChange={e => { setKey(e.target.value); change({}); }} />
              {form.keyHint && <label><input type="checkbox" checked={clearKey} onChange={e => { setClearKey(e.target.checked); change({}); }} /> Remove saved key</label>}
            </li>
            <li className="api-setting shelf-field">
              <label htmlFor="review-kind">API kind</label>
              <select id="review-kind" value={form.kind} onChange={e => change({ kind: e.target.value === "anthropic" ? "anthropic" : "openai" })}>
                <option value="openai">OpenAI compatible</option><option value="anthropic">Anthropic</option>
              </select>
            </li>
            <li className="api-setting shelf-field">
              <label htmlFor="review-model">Vision model name</label>
              <input id="review-model" value={form.model} required={form.enabled} onChange={e => change({ model: e.target.value })} />
            </li>
            <li className="api-setting shelf-field">
              <label htmlFor="review-limit">Maximum pages per book</label>
              <input id="review-limit" type="number" min={1} max={1000} required value={form.maxPages || ""} onChange={e => change({ maxPages: Number(e.target.value) })} />
            </li>
            <li className="api-setting"><fieldset className="api-choices">
              <legend>Review uploads from these profiles</legend>
              {profiles.map(profile => <div key={profile.id}><label>
                <input type="checkbox" checked={form.profiles.includes(profile.id)} onChange={e => change({ profiles:
                  e.target.checked ? [...form.profiles, profile.id] : form.profiles.filter(id => id !== profile.id) })} /> {profile.name}
              </label></div>)}
            </fieldset></li>
          </ul>
          <div className="api-edit-actions">
            <button className="button" type="submit" disabled={!dirty}>{pending === "save" ? "Saving..." : "Save settings"}</button>
            <button className="quiet-button" type="button" disabled={dirty || !form.model} onClick={() => void test()}>{pending === "test" ? "Testing..." : "Test"}</button>
          </div>
        </fieldset>
        <p role="status" className="admin-hint">{message || (dirty ? "Save these settings to test the endpoint." : "")}</p>
      </form>}
    </section>
  );
}
