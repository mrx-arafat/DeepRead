import { useEffect, useId, useState } from "react";
import type { FormEvent } from "react";
import { Plus } from "lucide-react";
import type { AdminProfile, NewApiService, OpenRouterAdminView, OpenRouterTest } from "../../shared/types.ts";
import { api } from "../api.ts";
import { forgetAiStatus } from "../reader/aiStatusStore.ts";
import { AddService } from "./AdminApiService.tsx";
import { ApiModelReaders } from "./ApiModelReaders.tsx";
import { ApiModelStats } from "./ApiModelStats.tsx";
import { ApiServiceItem } from "./ApiServiceItem.tsx";
import { serviceAt } from "./apiServices.ts";
import { reason } from "./profileText.ts";

type Props = {
  profiles: AdminProfile[];
  /** The profile as it is now, after the admin gave or took back the API Model. */
  onProfileChanged: (profile: AdminProfile) => void;
  /** A service, key or model changed, so what this server can answer with may have too. */
  onChanged: () => void;
};

/** The one part that is open to be changed: a service's models or settings, the form for a new service, or the limit. */
type Open = { service: string; what: "models" | "settings" } | "add" | "limit" | null;

/** Which models a reader can pick from in Ask, in a sentence. */
function offeredText({ services, usual }: OpenRouterAdminView): string {
  const names = services.flatMap((service) =>
    service.models.filter((model) => model.offered || `${service.id}:${model.id}` === usual).map((model) => (`${service.id}:${model.id}` === usual ? `${model.name} (usual)` : model.name)),
  );
  if (names.length === 0) return "Nothing yet. Add a model above.";
  if (names.length === 1) return "Only the usual model, so there is nothing to pick. Offer one more, and a reader can put the same question to both.";
  return `${names.length} models to pick from: ${names.join(", ")}.`;
}

/**
 * The AI services behind the API Model, as one card: the usual model at a glance, each service with its key and models
 * (any number of services, named or at an address of the admin's own), what readers can pick from in Ask, the daily
 * limit, and the readers, who can be given the API Model or have it taken back, or have asked for it and wait for an
 * answer here. All of it answers on the admin's keys, so it uses nobody's Claude Code or Codex sign-in.
 */
export function AdminApiModel({ profiles, onProfileChanged, onChanged }: Props) {
  const limitId = useId();
  const [view, setView] = useState<OpenRouterAdminView | null>(null);
  const [open, setOpen] = useState<Open>(null);
  const [limit, setLimit] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  // What went wrong, and at which piece of work, so it is said where the admin is looking.
  const [failed, setFailed] = useState<{ at: string; message: string } | null>(null);
  const [tested, setTested] = useState<{ id: string; result: OpenRouterTest } | null>(null);

  useEffect(() => {
    let current = true;
    api
      .adminApiModel()
      .then((found) => current && setView(found))
      .catch((err: unknown) => current && setFailed({ at: "load", message: reason(err, "The AI services could not be loaded.") }));
    return () => {
      current = false;
    };
  }, []);

  const services = view?.services ?? [];
  const kept = services.find((service) => view?.usual?.startsWith(`${service.id}:`));
  const usual = kept ? { kept, service: serviceAt(kept.baseUrl) } : null;
  const ready = usual !== null && (usual.kept.keySet || !usual.service.needsKey);
  const chip = ready ? { tone: "ready", label: "Ready" } : { tone: "warn", label: services.length === 0 ? "Needs a service" : usual ? "Needs an API key" : "Needs a model" };
  const readers = profiles.filter((profile) => !profile.admin);
  const changing = busy !== null;
  // Work on a service or its models is named after the service.
  const failedAt = services.find((service) => failed?.at.includes(`-${service.id}`))?.id ?? null;

  /** Opens one thing on the card, or shuts it. What went wrong before is over. */
  function show(what: typeof open) {
    setFailed(null);
    setOpen(what);
  }

  /** Does one piece of work at a time, and says whether it was done. */
  async function run(name: string, work: () => Promise<void>): Promise<boolean> {
    setBusy(name);
    setFailed(null);
    try {
      await work();
      return true;
    } catch (err) {
      setFailed({ at: name, message: reason(err, "That could not be done. Please try again.") });
      return false;
    } finally {
      setBusy(null);
    }
  }

  /** Runs a change that answers with the whole new state. */
  const change = (name: string, work: () => Promise<OpenRouterAdminView>, then?: (next: OpenRouterAdminView) => void): Promise<boolean> =>
    run(name, async () => {
      setTested(null);
      const next = await work();
      setView(next);
      then?.(next);
      forgetAiStatus();
      onChanged();
    });

  const add = (service: NewApiService) =>
    change(
      "add",
      () => api.addApiService(service),
      // It has no model yet: that is the next thing to pick.
      (next) => {
        const added = next.services.find((one) => !services.some((before) => before.id === one.id));
        setOpen(added ? { service: added.id, what: "models" } : null);
      },
    );

  const test = (id: string) =>
    void run(`test-${id}`, async () => {
      setTested(null);
      setTested({ id, result: await api.testApiModel(id) });
    });

  function saveLimit(event: FormEvent) {
    event.preventDefault();
    void change("limit", () => api.saveApiModel({ dailyLimit: Number(limit) }), () => setOpen(null));
  }

  const give = (reader: AdminProfile) =>
    run(`give-${reader.id}`, async () => {
      onProfileChanged(await api.approveAiRequest(reader.id, "openrouter"));
    });

  const takeBack = (reader: AdminProfile) =>
    run(`take-${reader.id}`, async () => {
      onProfileChanged(await api.updateProfile(reader.id, { ai: reader.ai.filter((id) => id !== "openrouter") }));
    });

  const turnDown = (reader: AdminProfile) =>
    run(`no-${reader.id}`, async () => {
      onProfileChanged(await api.declineAiRequest(reader.id, "openrouter"));
    });

  return (
    <section id="api-model" className="api-card" aria-labelledby="api-model-heading">
      <header className="api-card-head">
        <div>
          <h2 id="api-model-heading">AI services</h2>
          <p className="admin-hint api-card-intro">
            The usual model answers everything. The others are offered in Ask, so a reader can put the same question to another one. Readers have this as the
            “API Model”, once you give it to them.
          </p>
        </div>
        {view && (
          <div className="api-card-actions">
            <span className="api-chip" data-tone={chip.tone}>
              {chip.label}
            </span>
          </div>
        )}
      </header>

      {failed && failedAt === null && failed.at !== "add" && (
        <p className="inline-error api-card-error" role="alert">
          {failed.message}
        </p>
      )}

      <ApiModelStats view={view} usual={usual} />

      <ul className="api-services">
        {services.map((service) => (
          <ApiServiceItem
            key={service.id}
            service={service}
            usual={view?.usual ?? null}
            open={typeof open === "object" && open?.service === service.id ? open.what : null}
            onOpen={(what) => show(what && { service: service.id, what })}
            busy={busy}
            tested={tested}
            problem={failedAt === service.id ? failed!.message : null}
            onChange={(patch, busyWith) =>
              change(busyWith, () => api.changeApiService(service.id, patch), () => {
                if (patch.models === undefined) setOpen(null);
              })
            }
            onRemove={() => void change(`remove-${service.id}`, () => api.removeApiService(service.id), () => setOpen(null))}
            onUsual={(id) => void change(`usual-${id}`, () => api.setUsualModel(id))}
            onTest={test}
          />
        ))}
      </ul>
      {open === "add" ? (
        <div className="api-service api-service-new">
          <h3>Add a service</h3>
          <AddService taken={services.map((service) => service.baseUrl)} saving={busy === "add"} disabled={changing} onAdd={(service) => void add(service)} onCancel={() => show(null)} />
          {failed?.at === "add" && (
            <p className="inline-error api-card-error" role="alert">
              {failed.message}
            </p>
          )}
        </div>
      ) : (
        view && (
          <button type="button" className={services.length === 0 ? "button api-add-service" : "quiet-button api-add-service"} disabled={changing} onClick={() => show("add")}>
            <Plus size={18} aria-hidden /> Add a service
          </button>
        )
      )}

      <ul className="api-settings">
        <li className="api-setting">
          <h3>What readers see in Ask</h3>
          <p className="admin-hint">{view ? offeredText(view) : "Looking..."}</p>
        </li>
        <li className="api-setting">
          <div className="api-setting-row">
            <div>
              <h3>Daily limit</h3>
              <p className="admin-hint">
                {view ? `Each reader may make ${view.dailyLimit > 0 ? view.dailyLimit : "any number of"} requests a day, over all services together. Yours are never counted.` : "Looking..."}
              </p>
            </div>
            <div className="api-setting-actions">
              <button
                type="button"
                className="quiet-button"
                disabled={changing}
                aria-expanded={open === "limit"}
                onClick={() => {
                  setLimit(String(view?.dailyLimit ?? 100));
                  show(open === "limit" ? null : "limit");
                }}
              >
                Change
              </button>
            </div>
          </div>
          {open === "limit" && (
            <form
              className="api-edit"
              onSubmit={saveLimit}
              onKeyDown={(event) => {
                if (event.key === "Escape") show(null);
              }}
            >
              <label htmlFor={limitId} className="visually-hidden">
                Requests a reader may make each day
              </label>
              <input id={limitId} type="number" min={0} max={100000} step={1} inputMode="numeric" value={limit} autoFocus onChange={(event) => setLimit(event.target.value)} />
              <button type="submit" className="button" disabled={changing || limit.trim() === "" || Number(limit) === view?.dailyLimit}>
                {busy === "limit" ? "Saving..." : "Save limit"}
              </button>
              <button type="button" className="quiet-button" onClick={() => show(null)}>
                Cancel
              </button>
              <span className="admin-hint">0 means no limit.</span>
            </form>
          )}
        </li>
      </ul>

      <h3 className="api-subhead">Readers</h3>
      <ApiModelReaders
        readers={readers}
        view={view}
        ready={ready}
        busy={busy}
        onGive={(reader) => void give(reader)}
        onTakeBack={(reader) => void takeBack(reader)}
        onTurnDown={(reader) => void turnDown(reader)}
      />
      {!ready && view && readers.length > 0 && <p className="admin-hint">{chip.label}: set it up above before giving it to readers.</p>}
    </section>
  );
}
