// The admin's choice of what translates one book: under the Translation switch in Aa, and in the library's Edit
// book, where it can be made before the first chapter is translated.
import { useEffect, useId, useState } from "react";
import { Link } from "wouter";
import type { TranslatorPick } from "../../shared/types.ts";
import { isGone, TranslatorSelect } from "../admin/TranslatorSelect.tsx";
import { api } from "../api.ts";
import { useSession } from "../profiles/session.tsx";

/** Each place it stands in has its own look for a named field. */
const LOOK = {
  reader: { field: "settings-group", label: "settings-label", hint: "settings-hint", say: "Only you see this." },
  // Beside a Save and a Cancel that are not for it.
  library: { field: "shelf-field", label: undefined, hint: "shelf-hint", say: "Saved as soon as you choose. Only you see this." },
} as const;

/** Until the server has answered: the field stands in its place at once, so what is under it does not move. */
const WAITING: TranslatorPick = { model: null, usual: null, choices: [] };

/** Asks the server as it appears, so it is put on the page only once its panel is open. Nothing shows to a reader. */
export function BookTranslationModel({ bookId, place }: { bookId: string; place: keyof typeof LOOK }) {
  const id = useId();
  const { info } = useSession();
  // Without profiles the one reader has the admin's say. Viewing as someone else shows what they see.
  const mayChoose = info?.mode !== "profiles" || (info.session?.admin === true && !info.session.impersonatedBy);
  const look = LOOK[place];
  const [known, setKnown] = useState<TranslatorPick | null>(WAITING);
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => {
    if (!mayChoose) return;
    let cancelled = false;
    api
      .bookTranslationModel(bookId)
      .then((now) => !cancelled && setKnown(now))
      // No network, or not the admin after all: the panel is whole without it.
      .catch(() => !cancelled && setKnown(null));
    return () => {
      cancelled = true;
    };
  }, [bookId, mayChoose]);

  const waiting = known === WAITING;
  if (!mayChoose || !known) return null;

  const choose = async (model: string | null): Promise<void> => {
    setProblem(null);
    try {
      setKnown(await api.saveBookTranslationModel(bookId, model));
    } catch (error) {
      setProblem(error instanceof Error ? error.message : "The choice was not saved. Try again.");
    }
  };

  return (
    <div className={look.field}>
      <label className={look.label} htmlFor={id}>
        This book is translated by
      </label>
      <TranslatorSelect id={id} pick={known} usual="Usual" disabled={waiting} onChoose={choose} describedBy={`${id}-hint`} />
      <p id={`${id}-hint`} className={look.hint} role={problem ? "alert" : undefined}>
        {problem ??
          (!waiting && isGone(known) ? (
            "What you chose is not available now, so the usual one translates this book. Choose another."
          ) : (
            <>
              {look.say} Chapters already translated stay as they are. <Link to="/admin">Add an AI service</Link>
            </>
          ))}
      </p>
    </div>
  );
}
