// What the admin can have books translated by, as a select: for one book, and for the whole library.
import { useRef, useState } from "react";
import type { TranslatorPick } from "../../shared/types.ts";

/** The value of the usual one, which is no choice of its own. */
const USUAL = "";

/** Whether the choice made is no longer there, so the usual one translates meanwhile. */
export const isGone = ({ model, choices }: TranslatorPick): boolean => model !== null && !choices.some((one) => one.id === model && one.ready);

/** `usual` is what the first option is called; every other one stands under where it comes from. */
function TranslatorOptions({ pick, usual }: { pick: TranslatorPick; usual: string }) {
  const { model, choices } = pick;
  const groups = [...new Set(choices.map((one) => one.group))];
  // A closed select shows a name without its group, so a name two services share says which it is.
  const label = (id: string, name: string, group: string): string => (choices.some((other) => other.id !== id && other.name === name) ? `${name} (${group})` : name);
  return (
    <>
      <option value={USUAL}>{pick.usual ? `${usual} (${pick.usual})` : usual}</option>
      {model !== null && isGone(pick) && <option value={model}>Not available any more</option>}
      {groups.map((group) => (
        <optgroup key={group} label={group}>
          {choices
            .filter((one) => one.group === group && (one.ready || one.id !== model))
            .map((one) => (
              <option key={one.id} value={one.id} disabled={!one.ready}>
                {one.ready ? label(one.id, one.name, group) : `${one.name} (not installed)`}
              </option>
            ))}
        </optgroup>
      ))}
    </>
  );
}

type Props = {
  pick: TranslatorPick;
  /** What the first option is called. */
  usual: string;
  /** Keeps the choice, null being the usual one, and says so itself when it cannot. */
  onChoose: (model: string | null) => Promise<void>;
  id?: string;
  disabled?: boolean;
  labelledBy?: string;
  describedBy: string;
};

/**
 * Shows a choice at once and keeps it. It stays usable meanwhile, since a disabled select loses the keyboard's focus, and
 * arrow keys go through several choices in a moment: they are kept one after another, so the last one is what stays.
 */
export function TranslatorSelect({ pick, usual, onChoose, id, disabled, labelledBy, describedBy }: Props) {
  const wanted = useRef<string | null>(null);
  const [showing, setShowing] = useState<string | null>(null);

  async function choose(value: string): Promise<void> {
    const keeping = wanted.current !== null;
    wanted.current = value;
    setShowing(value);
    if (keeping) return;
    let kept: string;
    do {
      kept = wanted.current;
      await onChoose(kept === USUAL ? null : kept);
    } while (wanted.current !== kept);
    wanted.current = null;
    setShowing(null);
  }

  return (
    <select
      id={id}
      value={showing ?? pick.model ?? USUAL}
      disabled={disabled}
      aria-labelledby={labelledBy}
      aria-describedby={describedBy}
      onChange={(event) => void choose(event.target.value)}
    >
      <TranslatorOptions pick={pick} usual={usual} />
    </select>
  );
}
