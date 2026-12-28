import { useId, useState } from "react";
import type { FormEvent } from "react";
import { Plus } from "lucide-react";
import type { AdminProfile, AiProviderId, ApiServiceView, NewApiService, OpenRouterAdminView, OpenRouterTest } from "../../shared/types.ts";
import { api } from "../api.ts";
import { forgetAiStatus } from "../reader/aiStatusStore.ts";
import { AddService } from "./AdminApiService.tsx";
import { ApiModelReaders } from "./ApiModelReaders.tsx";
import { ApiModelStats } from "./ApiModelStats.tsx";
import { ApiServiceItem } from "./ApiServiceItem.tsx";
import { serviceAt } from "./apiServices.ts";
import { reason } from "./profileText.ts";
import { ownLimitsText } from "./sharing.ts";

type Props = {
  profiles: AdminProfile[];
  /** The services as the page has them, or null while they are looked up. */
  view: OpenRouterAdminView | null;
  /** The services as they are now, after a change made here. */
  onView: (view: OpenRouterAdminView) => void;
  /** The helpers that work on this server, or null while they are looked up. */
  installed: AiProviderId[] | null;
  /** Why the services could not be loaded. */
  loadProblem: string | null;
  /** The profile as it is now, after a service was shared with it or no longer. */
  onProfileChanged: (profile: AdminProfile) => void;
  /** A service, key or model changed, so what this server can answer with may have too. */
  onChanged: () => void;
  /** A service was taken away, and with it everyone's share of it. */
  onServiceRemoved: () => void;
  /** Opens the window where what one reader can use is changed. */
  onChoose: (reader: AdminProfile) => void;
  /** Says aloud what was just done, for a screen reader. */
  onAnnounce: (message: string) => void;
};

/** The one part that is open to be changed: something of one service, the form for a new service, or the limit. */
type Open = { service: string; what: "models" | "settings" | "share" } | "add" | "limit" | null;

/**
 * The AI services as one card: the usual model at a glance, each service with its key, who can use it and its models (any
 * number of services, named or at an address of the admin's own), the daily limit, and who gets what. All of it answers on
 * the admin's keys, so it uses nobody's Claude Code or Codex sign-in.
 */
export function AdminApiModel({ profiles, view, installed, onView, loadProblem, onProfileChanged, onChanged, onServiceRemoved, onChoose, onAnnounce }: Props) {
  const limitId = useId();
  const [open, setOpen] = useState<Open>(null);
  const [limit, setLimit] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  // What went wrong, and at which piece of work, so it is said where the admin is looking.
  const [failed, setFailed] = useState<{ at: string; message: string } | null>(null);
  const [tested, setTested] = useState<{ id: string; result: OpenRouterTest } | null>(null);

  const services = view?.services ?? [];
  const kept = services.find((service) => view?.usual?.startsWith(`${service.id}:`));
  const usual = kept ? { kept, service: serviceAt(kept.baseUrl) } : null;
  const ready = usual !== null && (usual.kept.keySet || !usual.service.needsKey);
  const chip = ready ? { tone: "ready", label: "Ready" } : { tone: "warn", label: services.length === 0 ? "Needs a service" : usual ? "Needs an API key" : "Needs a model" };
  const readers = profiles.filter((profile) => !profile.admin);
  const ownLimits = ownLimitsText(readers);
  const changing = busy !== null;
  // Work on a service or its models is named after the service.
  const failedAt = services.find((service) => failed?.at.includes(`-${service.id}`))?.id ?? null;
  const cardProblem = failed && failedAt === null && failed.at !== "add" ? failed.message : loadProblem;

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
      onView(next);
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

  const share = (service: ApiServiceView, reader: AdminProfile, on: boolean) =>
    void run(`share-${service.id}`, async () => {
      onProfileChanged(await (on ? api.shareService : api.stopSharingService)(reader.id, service.id));
      // The admin may be reading as this person, whose helpers have just changed.
      forgetAiStatus();
      onAnnounce(on ? `Shared ${service.name} with ${reader.name}.` : `Stopped sharing ${service.name} with ${reader.name}.`);
    });

  return (
    <section id="api-model" className="api-card" aria-labelledby="api-model-heading">
      <header className="api-card-head">
        <div>
          <h2 id="api-model-heading">AI services</h2>
          <p className="admin-hint api-card-intro">
            Every service here is yours alone until you share it. The usual model answers whoever has its service; the other models on offer are for Ask.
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

      {cardProblem && (
        <p className="inline-error api-card-error" role="alert">
          {cardProblem}
        </p>
      )}

      <ApiModelStats view={view} usual={usual} ownLimits={ownLimits !== ""} />

      <ul className="api-services">
        {services.map((service) => (
          <ApiServiceItem
            key={service.id}
            service={service}
            usual={view?.usual ?? null}
            open={typeof open === "object" && open?.service === service.id ? open.what : null}
            onOpen={(what) => show(what && { service: service.id, what })}
            readers={readers}
            onShare={(reader, on) => share(service, reader, on)}
            shareProblem={failed?.at === `share-${service.id}` ? failed.message : null}
            busy={busy}
            tested={tested}
            problem={failedAt === service.id && !failed!.at.startsWith("share-") ? failed!.message : null}
            onChange={(patch, busyWith) =>
              change(busyWith, () => api.changeApiService(service.id, patch), () => {
                if (patch.models === undefined) setOpen(null);
              })
            }
            onRemove={() =>
              void change(`remove-${service.id}`, () => api.removeApiService(service.id), () => {
                setOpen(null);
                onServiceRemoved();
              })
            }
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
          <div className="api-setting-row">
            <div>
              <h3>Daily limit</h3>
              <p className="admin-hint">
                {view ? `Each reader may make ${view.dailyLimit > 0 ? view.dailyLimit : "any number of"} requests a day, over all services together. Yours are never counted.` : "Looking..."}
              </p>
              {view && readers.length > 0 && <p className="admin-hint">{ownLimits || "To give one reader their own, press Change beside their name below."}</p>}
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

      <h3 className="api-subhead">Who gets what</h3>
      <ApiModelReaders readers={readers} view={view} installed={installed} onChoose={onChoose} />
    </section>
  );
}
