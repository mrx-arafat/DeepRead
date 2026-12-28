// How many requests of the AI services one reader may make in a day: what everyone has, a number of their own, or any number.
import { useId, useState } from "react";
import type { FormEvent } from "react";
import type { AdminProfile, OpenRouterAdminView } from "../../shared/types.ts";
import { modelsUsedText } from "./sharing.ts";

type Mode = "same" | "own" | "none";

type Props = {
  profile: AdminProfile;
  view: OpenRouterAdminView;
  /** Something in the window is being saved. */
  busy: boolean;
  /** Keeps the limit, null being the one everyone has, and says so itself when it cannot. */
  onSave: (limit: number | null) => Promise<void>;
};

const MAX = 100_000;
/** Where a number of their own starts while everyone has no limit. */
const SUGGESTED = 100;

const modeOf = (limit: number | undefined): Mode => (limit === undefined ? "same" : limit === 0 ? "none" : "own");

/**
 * Applied at once, like the switches around it, but for a number of their own: that waits for Save, so a reader is never
 * held to the first digit of it.
 */
export function DailyLimit({ profile, view, busy, onSave }: Props) {
  const id = useId();
  const [showing, setShowing] = useState<Mode | null>(null);
  const [text, setText] = useState(String(profile.aiDailyLimit || view.dailyLimit || SUGGESTED));

  const kept = modeOf(profile.aiDailyLimit);
  const mode = showing ?? kept;
  const number = Number(text);
  const right = text.trim() !== "" && Number.isInteger(number) && number >= 1 && number <= MAX;
  const used = view.usedToday[profile.id] ?? 0;
  const models = modelsUsedText(view, profile.id);
  const everyone = view.dailyLimit > 0 ? `${view.dailyLimit} a day` : "no limit";

  async function save(next: Mode, limit: number | null): Promise<void> {
    if (busy) return;
    setShowing(next);
    if (limit !== (profile.aiDailyLimit ?? null)) await onSave(limit);
    setShowing(null);
  }

  function saveOwn(event: FormEvent): void {
    event.preventDefault();
    if (right) void save("own", number);
  }

  return (
    <>
      <p className="access-used">{used === 0 ? "Nothing used today." : `${used} used today${models && `: ${models}`}.`}</p>
      <fieldset className="access-models" aria-describedby={`${id}-hint`}>
        <legend className="visually-hidden">Requests {profile.name} may make each day</legend>
        <label className="access-model">
          <input type="radio" name={id} checked={mode === "same"} onChange={() => void save("same", null)} />
          <span>
            Same as everyone <span className="access-limit-now">({everyone})</span>
          </span>
        </label>
        <label className="access-model">
          <input type="radio" name={id} checked={mode === "own"} onChange={() => setShowing("own")} />
          <span>Their own number</span>
        </label>
        {mode === "own" && (
          <form className="access-limit" onSubmit={saveOwn}>
            <label htmlFor={`${id}-number`}>Requests a day</label>
            <input
              id={`${id}-number`}
              type="number"
              min={1}
              max={MAX}
              step={1}
              inputMode="numeric"
              value={text}
              aria-invalid={!right || undefined}
              onChange={(event) => setText(event.target.value)}
            />
            <button type="submit" className="button" disabled={busy || !right || number === profile.aiDailyLimit}>
              {number === profile.aiDailyLimit ? "Saved" : "Save"}
            </button>
          </form>
        )}
        <label className="access-model">
          <input type="radio" name={id} checked={mode === "none"} onChange={() => void save("none", 0)} />
          <span>No limit</span>
        </label>
        <p id={`${id}-hint`} className="access-model-hint">
          {mode === "own" && !right
            ? `Write a whole number from 1 to ${MAX.toLocaleString("en")}.`
            : mode === "own" && kept !== "own"
              ? `Nothing changes for ${profile.name} until you save.`
              : "Counts every request to your AI services, translation too. Claude Code and Codex are not counted."}
        </p>
      </fieldset>
    </>
  );
}
