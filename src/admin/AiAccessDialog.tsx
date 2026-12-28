import { ChevronDown } from "lucide-react";
import { useId, useLayoutEffect, useRef, useState } from "react";
import { sharedOf } from "../../shared/apiReach.ts";
import { AI_PROVIDER_HELP, AI_PROVIDERS } from "../../shared/types.ts";
import type { AdminProfile, AiProviderId, AiStatus, ApiServiceView, OpenRouterAdminView } from "../../shared/types.ts";
import { api } from "../api.ts";
import { DailyLimit } from "./DailyLimit.tsx";
import { reason } from "./profileText.ts";
import { ServiceModels } from "./ServiceModels.tsx";
import { getsText, listed, modelsFrom } from "./sharing.ts";
import "./people-access.css";

type Props = {
  profile: AdminProfile;
  /** What this server can answer with, as the admin sees it. */
  helpers: AiStatus;
  /** The admin's API services, or null while they are not known. */
  view: OpenRouterAdminView | null;
  /** Why the services could not be loaded, when they could not. */
  viewProblem: string | null;
  onChange: (profile: AdminProfile) => void;
  onClose: () => void;
};

/** How many of a service's models its row names before the rest are counted. */
const NAMED = 3;

/** "Haiku, Qwen and Llama", or "Haiku, Qwen, Llama and 4 more". */
function namedModels(names: readonly string[]): string {
  return names.length <= NAMED ? listed(names) : `${names.slice(0, NAMED).join(", ")} and ${names.length - NAMED} more`;
}

/**
 * What one reader can use, in one place: a line that says what they get now, then a switch for each thing, applied at once,
 * with what they have asked for marked. Each of the admin's API services is shared on its own, whole or only some of its
 * models; Claude Code and Codex live on this server. A helper the server does not have, or a service with no model to
 * give, cannot be switched on, and one that was given can still be switched off.
 */
export function AiAccessDialog({ profile, helpers, view, viewProblem, onChange, onClose }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const headingId = useId();
  const serverId = useId();
  const servicesId = useId();
  const whyId = useId();
  const translationId = useId();
  // One change at a time across every switch: a switch sent from an out-of-date profile would undo the one before it.
  const [changing, setChanging] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** The service whose models are being chosen. */
  const [choosing, setChoosing] = useState<string | null>(null);

  useLayoutEffect(() => {
    const box = dialog.current;
    box?.showModal();
    return () => {
      if (box?.open) box.close();
    };
  }, []);

  async function save(work: () => Promise<AdminProfile>) {
    setChanging(true);
    setError(null);
    try {
      onChange(await work());
    } catch (err) {
      setError(reason(err, "That could not be saved. Please try again."));
    } finally {
      setChanging(false);
    }
  }

  const update = (patch: { ai?: AiProviderId[]; aiDismiss?: AiProviderId[]; aiTranslation?: boolean; aiDailyLimit?: number | null }) => save(() => api.updateProfile(profile.id, patch));

  // The API Model stays in the list exactly when the profile has it: it is given and taken by sharing services.
  const toggle = (id: AiProviderId) => update({ ai: profile.ai.includes(id) ? profile.ai.filter((one) => one !== id) : [...profile.ai, id] });

  const share = (service: ApiServiceView) =>
    save(() => (sharedOf(profile.aiServices, service.id) ? api.stopSharingService(profile.id, service.id) : api.shareService(profile.id, service.id)));

  const choose = (service: ApiServiceView, models: "all" | readonly string[]) =>
    save(() => (models.length === 0 ? api.stopSharingService(profile.id, service.id) : api.shareService(profile.id, service.id, models)));

  const local = helpers.providers.filter((helper) => helper.id !== "openrouter");
  const installed = helpers.providers.filter((helper) => helper.installed).map((helper) => helper.id);
  const askedForService = profile.aiRequested.includes("openrouter");

  return (
    <dialog
      ref={dialog}
      className="shelf-dialog share-dialog access-dialog"
      aria-labelledby={headingId}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onClose={onClose}
    >
      <h2 id={headingId}>AI for {profile.name}</h2>
      <p className="access-gets" aria-live="polite">
        {view && getsText(view, profile, installed)}
      </p>

      <h3 id={servicesId} className="access-group">
        Your AI services
      </h3>
      {askedForService && (
        <p className="access-asked">
          <span>
            {view && view.services.length > 0 ? `${profile.name} asked for one of these. Switch on what you want to share.` : `${profile.name} asked for an AI service.`}
          </span>
          <button type="button" className="quiet-button access-dismiss" disabled={changing} onClick={() => void update({ aiDismiss: ["openrouter"] })}>
            Turn down
          </button>
        </p>
      )}
      {view === null ? (
        <p className="access-empty">{viewProblem ?? "Looking for AI services..."}</p>
      ) : view.services.length === 0 ? (
        <p className="access-empty">No AI service yet. Add one on the AI services card.</p>
      ) : (
        <ul className="share-people" aria-labelledby={servicesId}>
          {view.services.map((service) => {
            const shared = sharedOf(profile.aiServices, service.id);
            const on = shared !== null;
            const some = on && shared !== "all";
            const { answers, others } = modelsFrom(view, some ? shared.map((model) => `${service.id}:${model}`) : [service.id]);
            const usual = service.models.some((model) => `${service.id}:${model.id}` === view.usual && (!some || shared.includes(model.id)));
            const unavailable = answers === null && !on;
            const note = `${whyId}-${service.id}`;
            // With one model, on offer, there is nothing to choose between.
            const choosable = service.canAnswer && service.models.length > 0 && (service.models.length > 1 || answers === null || some);
            const open = choosable && choosing === service.id;
            return (
              <li key={service.id} className="share-person ai-person">
                <span className="share-who">
                  <span className="access-service">
                    <span className="access-name">{service.name}</span>
                    {usual && <span className="access-tag">Usual model</span>}
                  </span>
                  <span id={note} className="share-state">
                    {answers !== null
                      ? `${some ? "Only " : ""}${namedModels([answers, ...others])}`
                      : !service.canAnswer
                        ? "Needs its API key first."
                        : some
                          ? "The model you chose was taken away."
                          : "No model on offer yet."}
                  </span>
                  {choosable && (
                    <button
                      type="button"
                      className="link-button access-choose"
                      aria-expanded={open}
                      aria-label={`Choose models of ${service.name} for ${profile.name}`}
                      onClick={() => setChoosing(open ? null : service.id)}
                    >
                      Choose models <ChevronDown size={16} aria-hidden />
                    </button>
                  )}
                </span>
                <button
                  type="button"
                  role="switch"
                  className="switch"
                  aria-checked={on}
                  aria-label={`Share ${service.name} with ${profile.name}`}
                  aria-describedby={note}
                  aria-disabled={changing || unavailable || undefined}
                  data-unavailable={unavailable || undefined}
                  onClick={changing || unavailable ? undefined : () => void share(service)}
                >
                  <span className="switch-track" aria-hidden />
                </button>
                {open && <ServiceModels name={profile.name} service={service} usual={view.usual} shared={shared} busy={changing} onChoose={(models) => choose(service, models)} />}
              </li>
            );
          })}
        </ul>
      )}

      <h3 id={serverId} className="access-group">
        On this server
      </h3>
      <ul className="share-people" aria-labelledby={serverId}>
        {local.map((helper) => {
          const on = profile.ai.includes(helper.id);
          const asked = profile.aiRequested.includes(helper.id);
          const unavailable = !helper.installed && !on;
          return (
            <li key={helper.id} className="share-person ai-person">
              <span className="share-who">
                <span className="share-name">{AI_PROVIDERS[helper.id]}</span>
                <span className="share-state">{helper.installed ? AI_PROVIDER_HELP[helper.id] : "Cannot be given: not installed on this server."}</span>
                {asked && (
                  <span className="ai-asked">
                    Asked for this.{" "}
                    <button type="button" className="link-button access-turn-down" disabled={changing} onClick={() => void update({ aiDismiss: [helper.id] })}>
                      Turn down
                    </button>
                  </span>
                )}
              </span>
              {/* aria-disabled, not disabled: keyboard focus must not fall off the switch that was just pressed. */}
              <button
                type="button"
                role="switch"
                className="switch"
                aria-checked={on}
                aria-label={`Give ${profile.name} ${AI_PROVIDERS[helper.id]}`}
                aria-disabled={changing || unavailable || undefined}
                data-unavailable={unavailable || undefined}
                onClick={changing || unavailable ? undefined : () => void toggle(helper.id)}
              >
                <span className="switch-track" aria-hidden />
              </button>
            </li>
          );
        })}
      </ul>

      <h3 id={translationId} className="access-group">
        Chapter translation
      </h3>
      <ul className="share-people" aria-labelledby={translationId}>
        <li className="share-person ai-person">
          <span className="share-who">
            <span className="share-name">AI translation</span>
            <span id={`${translationId}-hint`} className="share-state">
              Whole chapters, by the AI you chose for translation. {profile.name} does not need any of the above for it.
            </span>
          </span>
          <button
            type="button"
            role="switch"
            className="switch"
            aria-checked={profile.aiTranslation}
            aria-label={`AI translation for ${profile.name}`}
            aria-describedby={`${translationId}-hint`}
            aria-disabled={changing || undefined}
            onClick={changing ? undefined : () => void update({ aiTranslation: !profile.aiTranslation })}
          >
            <span className="switch-track" aria-hidden />
          </button>
        </li>
      </ul>

      {view && (
        <>
          <h3 className="access-group">Daily limit</h3>
          <DailyLimit profile={profile} view={view} busy={changing} onSave={(aiDailyLimit) => update({ aiDailyLimit })} />
        </>
      )}

      {error && (
        <p className="inline-error" role="alert">
          {error}
        </p>
      )}
      <p className="admin-hint access-foot">They never see your keys.</p>
      <div className="shelf-edit-actions">
        <button type="button" className="button" onClick={onClose}>
          Done
        </button>
      </div>
    </dialog>
  );
}
