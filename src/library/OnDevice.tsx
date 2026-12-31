import { CircleMinus, CircleStop, Smartphone } from "lucide-react";
import type { BookSummary } from "../../shared/types.ts";
import type { Kept, OnDevice } from "../offline/keepBooks.ts";
import { shortTitle } from "./bookText.ts";
import "./offline-books.css";

/** What the reader can have done about a book on this device. */
export type DeviceAction = "keep" | "stop" | "remove";

/** All of it can be read here: also while a newer text was on its way and was stopped before it replaced anything. */
const isWhole = ({ state, have, of }: OnDevice): boolean => state === "whole" || (state === "stopped" && have >= of);

/**
 * What stands in the place of a book's reading time: how far it is with coming to this device and, with no connection
 * (`away`), what of it can be read. Null leaves the reading time there.
 */
function deviceWords(device: OnDevice, away: boolean): string | null {
  const { state, have, of, at, renews } = device;
  if (state === "running") return renews ? `Getting the new text, ${at} of ${of}` : `Keeping chapter ${at} of ${of}`;
  if (state === "queued") return "Waiting its turn";
  if (state === "waiting") return `Waiting for a connection, ${have} of ${of} here`;
  if (isWhole(device)) return null;
  if (have > 0 && (away || state === "stopped")) return `${have} of ${of} chapters here`;
  return away ? "Needs a connection" : null;
}

/** Nothing of it can be read with no connection. */
export const isOutOfReach = (device: OnDevice | undefined, away: boolean): boolean => away && device?.have === 0;

/** What there is to bring of a book that is not here whole. */
const keepLabel = (device: OnDevice): string =>
  device.state !== "stopped" || device.have === 0 ? "Keep on this device" : isWhole(device) && device.renews ? "Get the new text" : "Keep the rest";

const Mark = () => <Smartphone size={13} aria-hidden />;

/** The mark of a book that is here whole, or the words about one that is not. `children`: what else would be said there. */
export function DeviceNote({ device, away, children }: { device: OnDevice | undefined; away: boolean; children: React.ReactNode }) {
  const words = device && deviceWords(device, away);
  if (words) return <span>{words}</span>;
  return (
    <>
      {device && isWhole(device) && <span className="shelf-device" title="On this device"><Mark /><span className="visually-hidden">On this device</span></span>}
      {children}
    </>
  );
}

const DAY_MS = 24 * 60 * 60 * 1000;
const day = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "long" });

/** The copies go with the reader's sign-in. Said only when that is soon. */
function staysUntil(expiresAt: string | null): string | null {
  const ends = Date.parse(expiresAt ?? "");
  return ends - Date.now() < 7 * DAY_MS ? `It stays on this device until ${day.format(ends)}. Then sign in again, and keep it again.` : null;
}

/** DeepRead in a browser tab of an iPhone or iPad, and not opened from the Home Screen. No other browser has `standalone`. */
const inPhoneTab = (): boolean => (navigator as { standalone?: boolean }).standalone === false && navigator.maxTouchPoints > 1;

export type DeviceActionsProps = {
  device: OnDevice;
  away: boolean;
  /** When the reader's sign-in ends; null without profiles. */
  expiresAt: string | null;
  onDevice: (action: DeviceAction) => void;
};

/** A book's actions for this device, in its menu. What is left to bring needs a connection, and is not offered without one. */
export function DeviceActions({ device, away, expiresAt, onDevice, title, id }: DeviceActionsProps & { title: string; id: string }) {
  const { state, have } = device;
  if (state === "queued" || state === "running" || state === "waiting") {
    return (
      <button type="button" aria-label={`Stop keeping ${title}`} onClick={() => onDevice("stop")}>
        <CircleStop size={18} aria-hidden /> Stop keeping
      </button>
    );
  }
  const begun = state === "whole" || (state === "stopped" && have > 0);
  const offered = state !== "whole" && !away;
  const label = keepLabel(device);
  const until = staysUntil(expiresAt);
  return (
    <>
      {offered && (
        <button type="button" className="shelf-menu-told" aria-label={`${label}: ${title}`} aria-describedby={`${id}-keep`} onClick={() => onDevice("keep")}>
          <Smartphone size={18} aria-hidden />
          <span>
            {label}
            <small id={`${id}-keep`}>
              Read it without a connection. Leave DeepRead open until it is done.
              {inPhoneTab() && (
                <span className="shelf-menu-more">
                  First add DeepRead to your Home Screen, and keep the book there. The app has its own copies, and Safari may
                  delete these after 7 days.
                </span>
              )}
              {until && <span className="shelf-menu-more">{until}</span>}
            </small>
          </span>
        </button>
      )}
      {begun && (
        <button type="button" className="shelf-menu-told" aria-label={`Remove ${title} from this device`} aria-describedby={`${id}-let-go`} onClick={() => onDevice("remove")}>
          <CircleMinus size={18} aria-hidden />
          <span>
            Remove from this device
            <small id={`${id}-let-go`}>
              It stays in your library.
              {until && !offered && <span className="shelf-menu-more">{until}</span>}
            </small>
          </span>
        </button>
      )}
    </>
  );
}

/** Above the books with no connection: which of them can be read. */
export function AwayNotice({ kept }: { kept: Kept }) {
  const books = [...kept.books.values()];
  return (
    <p className="inline-notice" role="status">
      {navigator.onLine === false ? "You are offline. " : "DeepRead is not answering. "}
      {books.some(isWhole) ? (
        <>Books with this mark <span className="shelf-device"><Mark /></span> can be read.</>
      ) : books.some(({ have }) => have > 0) ? (
        "You can read the chapters that are on this device."
      ) : (
        "None of these books is on this device."
      )}
    </p>
  );
}

/** Above the books: this device had no room for all of a book. */
export function NoRoomNotice({ book, device, onClose }: { book: BookSummary; device: OnDevice; onClose: () => void }) {
  const { have, of } = device;
  const title = `“${shortTitle(book.title)}”`;
  return (
    <div className="inline-notice adds-notice">
      <div>
        <p role="alert">
          There is no more room on this device.{" "}
          {have > 0
            ? `${have} of ${of} chapters of ${title} ${have === 1 ? "is" : "are"} here and can be read. Make some room, then choose ${keepLabel(device)}.`
            : `Make some room, then choose ${keepLabel(device)} for ${title} again.`}
        </p>
      </div>
      <button type="button" className="quiet-button" onClick={onClose}>Close</button>
    </div>
  );
}
