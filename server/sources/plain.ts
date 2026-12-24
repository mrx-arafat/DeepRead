// Library catalogues write for librarians: "Hull, Helen R. (Helen Rose), 1888-1971", titles broken over two lines, a page
// of notes where a sentence would do. These turn what they say into what a reader would.

/** Letters and digits only, without accents or capitals, one space between words: what a search compares. */
export function fold(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[\p{M}'\u2018\u2019]+/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

/** A title on one line: a line break in a catalogue stands where a title page starts its subtitle. */
export function plainTitle(title: string): string {
  return title
    .trim()
    .replace(/([:;,.!?-]?)\s*[\r\n]+\s*/g, (_, mark: string) => (mark ? `${mark} ` : ": "))
    .replace(/\s+/g, " ")
    // "Pride and prejudice : a novel", as library cards space it.
    .replace(/ ([:;])(?= )/g, "$1");
}

const YEARS = /^(?:(?:active|approximately|born|died|ca\.?|fl\.?|b\.|d\.)\s|[-\d])|\bcent(?:ury|\.)/i;
const SUFFIX = /^(?:Jr|Sr|II|III|IV)\.?$/;
/** What someone did for a book other than write it, as library cards say after the name: "ill", "[Translator]". */
const HELPED = /(?:\[[^\]]+\]|,\s*(?:editor|ed|translator|tr|trans|illustrator|ill|illus|contributor|compiler|comp)\.?)\s*$/i;
const WROTE = /,\s*(?:joint )?author\.?\s*$/i;

/** One person or body: "Tolstoy, Leo, graf, 1828-1910" is Leo Tolstoy, "Voltaire, 1694-1778" is Voltaire. */
function person(entry: string): string {
  const [family = "", ...rest] = entry
    .replace(HELPED, "")
    .replace(WROTE, "")
    .replace(/\[[^\]]*\]|\([^)]*\)/g, " ")
    .split(",")
    .map((part) => part.replace(/\s+/g, " ").trim())
    .filter(Boolean);
  const named = rest.filter((part) => !YEARS.test(part));
  const suffix = named.find((part) => SUFFIX.test(part));
  const given = named.find((part) => !SUFFIX.test(part));
  // "Augustine, of Hippo, Saint" is read as it stands; "Marcus Aurelius, Emperor of Rome" is a title, not a first name.
  const whole = !given || (/\bof\b/.test(given) && !/^of\b/.test(given)) || /^\p{Ll}/u.test(given.replace(/^of\b/, "Of"))
    ? family
    : /^of\b/.test(given) ? `${family} ${given}` : `${given} ${family}`;
  return suffix ? `${whole} ${suffix}` : whole;
}

const peopleOf = (raw: string | null): string[] => (raw ?? "").split(";").map((part) => part.trim()).filter(Boolean);

/** "Translated by Constance Garnett": what tells one edition of a foreign book from the next. */
export function plainTranslator(raw: string | null): string | null {
  const names = peopleOf(raw).filter((part) => /\[Translator\]\s*$/i.test(part)).map(person).filter(Boolean);
  return names.length > 0 ? `Translated by ${names.slice(0, 2).join(" and ")}` : null;
}

/**
 * The people who wrote a book, as its cover would name them. A library card lists them "Family, Given, dates [Role]",
 * separated by semicolons; whoever has a role (editor, translator) is named only when nobody is said to have written it.
 */
export function plainAuthor(raw: string | null): string | null {
  const people = peopleOf(raw);
  const writers = people.filter((part) => !HELPED.test(part));
  const names = [...new Set((writers.length > 0 ? writers : people.slice(0, 1)).map(person).filter(Boolean))];
  if (names.length === 0) return null;
  if (names.length > 3) return `${names[0]} and others`;
  return names.length === 1 ? names[0]! : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
}

/** How much of a description a card has room for. */
const SUMMARY_CHARS = 340;

/** The first sentences of a description, whole ones only where it has any that fit; null when it says nothing. */
export function shortSummary(text: string | null): string | null {
  const said = (text ?? "")
    .replace(/<[^>]*>/g, " ")
    .replace(/&(amp|lt|gt|quot|apos|nbsp|#39);/g, (_, name: string) => ({ amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", "#39": "'" })[name]!)
    .replace(/\s+/g, " ")
    .trim();
  if (said.length < 20) return null;
  if (said.length <= SUMMARY_CHARS) return said;
  const room = said.slice(0, SUMMARY_CHARS);
  const sentences = /^.{40,}[.!?]["'\u201d\u2019)]?(?= )/su.exec(room)?.[0];
  return sentences ?? `${room.slice(0, room.lastIndexOf(" "))}...`;
}
