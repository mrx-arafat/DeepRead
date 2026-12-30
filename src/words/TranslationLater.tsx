import type { ReactElement } from "react";
import "./translation-later.css";

export const TRANSLATION_LATER = "Translation comes when you are online";

/** In the place of a kept word's translation, for as long as nobody could give one. */
export const TranslationLater = (): ReactElement => <p className="translation-later">{TRANSLATION_LATER}</p>;
