import { Check } from "lucide-react";
import { useState } from "react";
import { AI_PROVIDER_HELP, AI_PROVIDERS } from "../../shared/types.ts";
import type { AdminProfile, AiProviderId, AiRequest, OpenRouterAdminView } from "../../shared/types.ts";
import { api } from "../api.ts";
import { Avatar } from "../profiles/Avatar.tsx";
import { askedAgo } from "./askedAgo.ts";
import { reason } from "./profileText.ts";
import { listed, modelsFrom } from "./sharing.ts";
import "./people-access.css";

type Props = {
  requests: AiRequest[];
  /** Which helpers this server can answer with: a request for one it lacks cannot be approved until it is set up. */
  ready: Partial<Record<AiProviderId, boolean>>;
  /** The profile as it is now, after a request was approved or turned down. */
  onChanged: (profile: AdminProfile) => void;
  onAnnounce: (message: string) => void;
  /** The admin's API services, or null while they are not known. */
  view: OpenRouterAdminView | null;
  /** Opens the window of everything one reader may use. */
  onChoose: (profileId: string) => void;
};

/** Where to go to make a helper work, for a request that cannot be approved yet. */
const SET_UP: Record<AiProviderId, string> = {
  claude: "Install Claude Code on this computer first.",
  codex: "Install Codex on this computer first.",
  openrouter: "Set up an AI service below first.",
};

/**
 * What readers are waiting on: who asked for which helper, how long ago, and a button that gives it to them. A request for
 * the API Model is a request for one of the admin's services, so the admin ticks which to share before approving. It is the
 * first thing on the page when there is something to answer, and nothing when there is not.
 */
export function AiRequestsInbox({ requests, ready, onChanged, onAnnounce, view, onChoose }: Props) {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** The services the admin has ticked for each reader; none yet means the list starts as it would for anyone. */
  const [picked, setPicked] = useState<Record<string, string[]>>({});

  // A service a reader could use has a model on offer and the key it needs.
  const usable = view?.services.filter((service) => modelsFrom(view, [service.id]).answers !== null) ?? [];

  /** What is ticked for a reader now. With one service there is nothing to choose, so it starts ticked. */
  const ticked = (profileId: string) => {
    const chosen = picked[profileId] ?? (usable.length === 1 ? [usable[0]!.id] : []);
    return usable.filter((service) => chosen.includes(service.id));
  };

  function tick(profileId: string, service: string) {
    const now = ticked(profileId).map((one) => one.id);
    setPicked((all) => ({ ...all, [profileId]: now.includes(service) ? now.filter((id) => id !== service) : [...now, service] }));
  }

  async function answer(request: AiRequest, approve: boolean) {
    const { id, name } = request.profile;
    const { helper } = request;
    const services = helper === "openrouter" ? ticked(id) : [];
    setBusy(`${id}/${helper}/${approve ? "yes" : "no"}`);
    setError(null);
    try {
      const updated = !approve
        ? await api.declineAiRequest(id, helper)
        : helper === "openrouter"
          ? await api.approveAiRequest(id, helper, services.map((one) => one.id))
          : await api.approveAiRequest(id, helper);
      setPicked(({ [id]: _answered, ...rest }) => rest);
      onChanged(updated);
      const what = helper === "openrouter" ? "an AI service" : AI_PROVIDERS[helper];
      onAnnounce(
        !approve
          ? `Turned down ${name}'s request for ${what}.`
          : helper === "openrouter"
            ? `Shared ${listed(services.map((one) => one.name))} with ${name}.`
            : `Gave ${name} ${what}.`,
      );
    } catch (err) {
      setError(reason(err, "That could not be done. Please try again."));
    } finally {
      setBusy(null);
    }
  }

  if (requests.length === 0) return null;
  return (
    <section className="ai-inbox" aria-labelledby="ai-inbox-heading">
      <header className="ai-inbox-head">
        <h2 id="ai-inbox-heading">Waiting for you</h2>
        <span className="ai-inbox-count" aria-label={`${requests.length} waiting`}>
          {requests.length}
        </span>
      </header>
      <p className="admin-hint">Readers asking for an AI helper. Approve gives it to them at once.</p>
      {error && (
        <p className="inline-error" role="alert">
          {error}
        </p>
      )}
      <ul className="ai-inbox-list">
        {requests.map((request) => {
          const { profile, helper } = request;
          const service = helper === "openrouter";
          const chosen = service ? ticked(profile.id).map((one) => one.id) : [];
          // For a service, what can be shared decides, not whether the admin's own usual model can answer.
          const can = service ? chosen.length > 0 : ready[helper] === true;
          const setUp = service ? view !== null && usable.length === 0 : ready[helper] !== true;
          return (
            <li key={`${profile.id}/${helper}`} className="ai-request">
              <Avatar profile={profile} size={44} />
              <div className="ai-request-body">
                <p className="ai-request-line">
                  <strong>{profile.name}</strong> asked for <strong className="ai-request-helper">{service ? "an AI service" : AI_PROVIDERS[helper]}</strong>
                </p>
                <p className="admin-meta">
                  Asked {askedAgo(request.requestedAt)}.{!service && ` ${AI_PROVIDER_HELP[helper]}`}
                </p>
                {setUp && <p className="ai-request-note">{SET_UP[helper]}</p>}
                {service && usable.length > 0 && (
                  <fieldset className="access-pick">
                    <legend>Share with {profile.name}:</legend>
                    <div className="access-chips">
                      {usable.map((one) => (
                        <label key={one.id} className="access-chip">
                          <input
                            type="checkbox"
                            className="visually-hidden"
                            checked={chosen.includes(one.id)}
                            disabled={busy !== null}
                            onChange={() => tick(profile.id, one.id)}
                          />
                          <span>
                            <span className="access-tick" aria-hidden>
                              <Check size={14} />
                            </span>
                            <span className="access-chip-name">{one.name}</span>
                          </span>
                        </label>
                      ))}
                    </div>
                  </fieldset>
                )}
                {service && (
                  <button type="button" className="link-button access-see-all" onClick={() => onChoose(profile.id)}>
                    See all of {profile.name}&apos;s AI
                  </button>
                )}
              </div>
              <div className="ai-request-actions">
                <button type="button" className="button" disabled={!can || busy !== null} onClick={() => void answer(request, true)}>
                  <Check size={16} aria-hidden /> {busy === `${profile.id}/${helper}/yes` ? (service ? "Sharing..." : "Giving...") : "Approve"}
                </button>
                <button type="button" className="quiet-button" disabled={busy !== null} onClick={() => void answer(request, false)}>
                  {busy === `${profile.id}/${helper}/no` ? "Turning down..." : "Not now"}
                </button>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
