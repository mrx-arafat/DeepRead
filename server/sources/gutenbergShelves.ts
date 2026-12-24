// Project Gutenberg's shelves under names a reader would look for, in the order and groups the window shows them.
// Its own names ("History - Modern (1750+)") stay the keys, since the catalogue files books under those.
import type { SourceShelf } from "../../shared/collections.ts";

/** Shelves made here, not by Gutenberg. */
export const WELL_KNOWN = "well-known";
export const NEWEST = "new";

/** The ones offered before "All shelves" is opened. */
const FRONT = [
  "Novels",
  "Short Stories",
  "Adventure",
  "Science-Fiction & Fantasy",
  "Crime, Thrillers and Mystery",
  "Philosophy & Ethics",
  "Biographies",
  "Poetry",
];

const GROUPS: Record<string, Record<string, string>> = {
  Stories: {
    "Classics of Literature": "Great classics",
    Novels: "Novels",
    "Short Stories": "Short stories",
    Adventure: "Adventure",
    "Science-Fiction & Fantasy": "Science fiction and fantasy",
    "Crime, Thrillers and Mystery": "Crime and mystery",
    Romance: "Romance",
    "Historical Novels": "Historical novels",
    Humour: "Humour",
    "Mythology, Legends & Folklore": "Myths and folklore",
    "Children & Young Adult Reading": "Children and young adults",
    Poetry: "Poetry",
    "Plays/Films/Dramas": "Plays",
    "British Literature": "British writers",
    "American Literature": "American writers",
    "French Literature": "French writers",
    "German Literature": "German writers",
    "Russian Literature": "Russian writers",
    "Literature - Other": "Writers from elsewhere",
  },
  "Lives and ideas": {
    Biographies: "Biographies",
    "Essays, Letters & Speeches": "Essays, letters and speeches",
    "Philosophy & Ethics": "Philosophy and ethics",
    "Religion/Spirituality": "Religion and spirit",
    "Psychiatry/Psychology": "Psychology",
    Politics: "Politics",
    Economics: "Economics",
    Sociology: "Society",
    "Gender & Sexuality Studies": "Women and men",
    "Law & Criminology": "Law and crime",
    "Teaching & Education": "Teaching",
    "Language & Communication": "Language",
    "Business/Management": "Business",
    "Parenthood & Family Relations": "Family",
    "Old Age & the Elderly": "Growing old",
    "Sexuality & Erotica": "Love and sex",
  },
  History: {
    "History - Ancient": "Ancient world",
    "History - Medieval/Middle Ages": "Middle Ages",
    "History - Early Modern (c. 1450-1750)": "1450 to 1750",
    "History - Modern (1750+)": "1750 and later",
    "History - American": "America",
    "History - British": "Britain",
    "History - European": "Europe",
    "History - Other": "Rest of the world",
    "History - Warfare": "War",
    "History - Religious": "Religion in history",
    "History - Royalty": "Kings and queens",
    "History - Schools & Universities": "Schools and universities",
    "Archaeology & Anthropology": "Archaeology and peoples",
  },
  "World and science": {
    "Travel Writing": "Travel",
    "Nature/Gardening/Animals": "Nature, gardens and animals",
    "Science - Biology": "Biology",
    "Science - Physics": "Physics",
    "Science - Chemistry/Biochemistry": "Chemistry",
    "Science - Earth/Agricultural/Farming": "Earth and farming",
    Mathematics: "Mathematics",
    "Engineering & Technology": "Engineering",
    "Health & Medicine": "Health and medicine",
    Nutrition: "Food and health",
    "Drugs/Alcohol/Pharmacology": "Drugs and alcohol",
    "Environmental Issues": "Environment",
  },
  "Arts and home": {
    Art: "Art",
    Music: "Music",
    Architecture: "Architecture",
    Fashion: "Fashion",
    "Cooking & Drinking": "Cooking",
    "How To ...": "How to",
    "Sports/Hobbies": "Sports and hobbies",
    Journals: "Magazines",
    "Journalism/Media/Writing": "Journalism and writing",
    "Encyclopedias/Dictionaries/Reference": "Reference",
    "Reports & Conference Proceedings": "Reports",
    "Research Methods/Statistics/Information Sys": "Research and statistics",
  },
};

const NAMED = new Map(Object.entries(GROUPS).flatMap(([group, shelves]) => Object.entries(shelves).map(([name, label]) => [name, { label, group }] as const)));
const LISTS = "Lists and series";
/** A list volunteers made is offered once it holds this many books: below that it is one magazine's stray issue. */
const LIST_AT_LEAST = 10;

export const shelfLabel = (name: string): string => NAMED.get(name)?.label ?? name.replace(/\s*\(Bookshelf\)$/, "");

/** What kind of book it is, in two or three words, for its card: the broad shelves say little beside these. */
export function tagsOf(shelves: string[]): string[] {
  const known = shelves.filter((name) => NAMED.has(name) && name !== "Classics of Literature");
  const order = [...NAMED.keys()];
  return known.sort((a, b) => order.indexOf(a) - order.indexOf(b)).slice(0, 3).map(shelfLabel);
}

/** The shelves for the window: the front ones first, then each group's in its own order, then the lists by size. */
export function arrange(counts: ReadonlyMap<string, number>): SourceShelf[] {
  const shelf = (name: string): SourceShelf[] => {
    const count = counts.get(name);
    if (!count) return [];
    return [{ name, label: shelfLabel(name), group: NAMED.get(name)?.group ?? LISTS, count, ...(FRONT.includes(name) ? { front: true } : {}) }];
  };
  const lists = [...counts]
    .filter(([name, count]) => !NAMED.has(name) && count >= LIST_AT_LEAST && !/^(?:FR|DE|IT|PT) /.test(name))
    .sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))
    .map(([name]) => name);
  return [...FRONT, ...[...NAMED.keys()].filter((name) => !FRONT.includes(name)), ...lists].flatMap(shelf);
}
