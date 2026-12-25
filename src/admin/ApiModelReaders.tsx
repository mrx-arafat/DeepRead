import type { AdminProfile, AiProviderId, OpenRouterAdminView } from "../../shared/types.ts";
import { Avatar } from "../profiles/Avatar.tsx";
import { getsText } from "./sharing.ts";

type Props = {
  /** Every profile but the admin's. */
  readers: AdminProfile[];
  view: Pick<OpenRouterAdminView, "services" | "usual" | "usedToday" | "dailyLimit"> | null;
  /** The helpers that work on this server, or null while they are looked up. */
  installed: AiProviderId[] | null;
  /** Opens the window where what this reader can use is changed. */
  onChoose: (reader: AdminProfile) => void;
};

/**
 * Who gets what, at the foot of the AI services card: for each reader the model that answers them and what else they may
 * pick in Ask, how much they used today, and the way to the window where it is changed.
 */
export function ApiModelReaders({ readers, view, installed, onChoose }: Props) {
  if (readers.length === 0) return <p className="admin-hint">Add a profile above, then share a service with them.</p>;
  return (
    <ul className="api-readers">
      {readers.map((reader) => {
        const asked = reader.aiRequested.includes("openrouter");
        const used = view?.usedToday[reader.id] ?? 0;
        const limit = view?.dailyLimit ?? 0;
        return (
          <li key={reader.id} className="api-reader" data-asked={asked || undefined}>
            <Avatar profile={reader} size={36} />
            <div className="api-reader-who">
              <span className="api-reader-name">{reader.name}</span>
              {asked ? (
                <span className="api-reader-note api-reader-asked">Asked for an AI service</span>
              ) : (
                <span className="api-reader-note">{view && installed ? getsText(view, reader, installed) : "Looking..."}</span>
              )}
              {reader.aiServices.length > 0 && (
                <span className="api-reader-meter">
                  <span className="api-meter" aria-hidden>
                    <span style={{ width: limit > 0 ? `${Math.min(100, (used / limit) * 100)}%` : used > 0 ? "100%" : "0%" }} />
                  </span>
                  <span className="api-reader-note">
                    {used}
                    {limit > 0 ? ` of ${limit}` : ""} today
                  </span>
                </span>
              )}
            </div>
            <button
              type="button"
              className={asked ? "button" : "quiet-button"}
              aria-label={`${asked ? "Choose" : "Change"} what ${reader.name} can use`}
              onClick={() => onChoose(reader)}
            >
              {asked ? "Choose" : "Change"}
            </button>
          </li>
        );
      })}
    </ul>
  );
}
