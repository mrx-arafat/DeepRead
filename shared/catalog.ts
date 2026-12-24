/**
 * The free classics DeepRead offers: public-domain books it can fetch from Project Gutenberg when a reader asks for one.
 * Translators and the licence are what each EPUB's own metadata or title page says; `translator` is null for a book
 * written in English, and UNNAMED where a translation names nobody. Lengths are word counts of those EPUBs.
 */
export interface Classic {
  /** The Project Gutenberg number. The server builds every address from it; none comes from a browser. */
  id: string;
  title: string;
  author: string;
  translator: string | null;
  /** Short, plain English note on what the book is about, to help a reader decide before adding it. */
  summary: string;
  /** What a reader may be looking for inside a volume kept whole. */
  includes?: string;
  words: number;
  /** The Collections source a book came from, when it is not a Project Gutenberg number: "zlib", "archive". */
  source?: string;
  /** The book's own page on its source, when it came from a search rather than the featured list. */
  sourceUrl?: string | null;
  /** The source's own licence line, when it came from a search. */
  licence?: string;
}

export interface ClassicCategory {
  name: string;
  subtitle: string;
  books: Classic[];
}

/** A source of books in the Collections window, with its own categories. One today: the free classics. */
export interface BookSource {
  name: string;
  /** Where its books come from. */
  provider: string;
  licence: string;
  categories: ClassicCategory[];
}

export const UNNAMED = "not named in this edition";
export const CLASSIC_LICENCE = "Public domain in the USA.";

export const classicSource = (id: string): string => `https://www.gutenberg.org/ebooks/${id}`;

/** Each category runs from easier to harder English: judged by sentence and word length, then by how old it reads. */
export const CATEGORIES: ClassicCategory[] = [
  {
    name: "Modern stories",
    subtitle: "Short fiction about everyday life, technology, and society.",
    books: [
      {
        id: "72890",
        title: "The Eternal Moment, and Other Stories",
        author: "E. M. Forster",
        translator: null,
        summary: "Six stories about modern life, love, and people cut off from nature. In The Machine Stops, everyone lives underground and talks through screens.",
        includes: "The Machine Stops",
        words: 40149,
      },
      {
        id: "40745",
        title: "Short Stories",
        author: "Fyodor Dostoevsky",
        translator: UNNAMED,
        summary: "Nine Russian stories mixing dark humor, dreams, and kindness toward struggling people. Ranges from talking graves to a man's dream of a better world.",
        includes: "Bobok; The Dream of a Ridiculous Man; The Heavenly Christmas Tree; The Peasant Marey",
        words: 83766,
      },
      {
        id: "13415",
        title: "The Lady with the Dog and Other Stories",
        author: "Anton Chekhov",
        translator: "Constance Garnett",
        summary: "Nine quiet stories about love, family life, and small disappointments in Russia. Follows ordinary people whose feelings shift in unexpected ways.",
        includes: "The Black Monk",
        words: 74582,
      },
    ],
  },
  {
    name: "Strange and unsettling tales",
    subtitle: "Stories of loneliness, fear, and strange events.",
    books: [
      {
        id: "1952",
        title: "The Yellow Wallpaper",
        author: "Charlotte Perkins Gilman",
        translator: null,
        summary: "A woman is told to rest alone in an upstairs bedroom to recover her health. As the days pass, she grows obsessed with the pattern on the yellow wallpaper.",
        words: 9131,
      },
      {
        id: "375",
        title: "An Occurrence at Owl Creek Bridge",
        author: "Ambrose Bierce",
        translator: null,
        summary: "During the American Civil War, a man stands on a bridge waiting to be hanged. Then he gets a sudden chance to escape.",
        words: 6795,
      },
      {
        id: "11438",
        title: "The Willows",
        author: "Algernon Blackwood",
        translator: null,
        summary: "Two friends paddle down a lonely river and camp on an island covered in willow trees. As storms close in, the wind and river begin to feel strangely alive.",
        words: 22611,
      },
      {
        id: "31377",
        title: "Weird Tales, Volume 1",
        author: "E. T. A. Hoffmann",
        translator: "J. T. Bealby",
        summary: "Six Gothic stories about music, obsession, and strange events, plus a short life of Hoffmann. The Sandman is a chilling tale of childhood fear.",
        includes: "The Sandman",
        words: 117378,
      },
    ],
  },
  {
    name: "Faith and vision",
    subtitle: "Classic writings on belief, devotion, and inner life.",
    books: [
      {
        id: "13871",
        title: "The Practice of the Presence of God",
        author: "Brother Lawrence",
        translator: UNNAMED,
        summary: "Short letters and conversations with a monk who worked in a monastery kitchen. He shares simple ways to feel close to God during ordinary daily tasks.",
        words: 14126,
      },
      {
        id: "77576",
        title: "The Writings of the Apostolic Fathers",
        author: "Multiple authors",
        translator: "Alexander Roberts, James Donaldson, Frederick Crombie",
        summary: "Early Christian letters and teachings written soon after the apostles. A long volume on faith, community, and courage in the ancient world.",
        includes: "The Epistle to Diognetus",
        words: 158874,
      },
      {
        id: "77935",
        title: "The Book of Enoch",
        author: "Anonymous",
        translator: "R. H. Charles",
        summary: "An ancient Jewish text describing visions of angels, heaven, and the end of time. Many later religious books drew ideas and images from these chapters.",
        includes: "1 Enoch",
        words: 42386,
      },
      {
        id: "1911",
        title: "Concerning Christian Liberty",
        author: "Martin Luther",
        translator: UNNAMED,
        summary: "A short 1520 treatise about faith and freedom. Luther argues that a believer is free inside yet called to serve others in love.",
        words: 21602,
      },
      {
        id: "41085",
        title: "The New Life (La Vita Nuova)",
        author: "Dante Alighieri",
        translator: "Dante Gabriel Rossetti",
        summary: "Dante tells the story of his love for Beatrice in a mix of prose and poems. He reflects on memory, grief, and how love shaped his writing.",
        words: 27820,
      },
      {
        id: "30526",
        title: "Illustrations of the Book of Job",
        author: "William Blake",
        translator: null,
        summary: "Blake's engraved picture sequence telling the biblical story of Job's suffering and faith. A short illustrated edition with brief lines of text.",
        words: 3142,
      },
      {
        id: "45315",
        title: "The Marriage of Heaven and Hell",
        author: "William Blake",
        translator: null,
        summary: "A bold poetic work filled with short proverbs and vivid visions of heaven and hell. Blake challenges old rules about reason, energy, and religion.",
        words: 7716,
      },
    ],
  },
];

export const FREE_CLASSICS: BookSource = {
  name: "Free classics",
  provider: "Project Gutenberg",
  licence: CLASSIC_LICENCE,
  categories: CATEGORIES,
};

export const findClassic = (id: string): Classic | undefined => CATEGORIES.flatMap((category) => category.books).find((book) => book.id === id);

/** Whether a classic matches a search query across title, author, translator, summary, or contained stories. */
export function matchesClassic(book: Classic, query: string): boolean {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return true;
  const text = [book.title, book.author, book.translator ?? "", book.includes ?? "", book.summary].join("\n").toLowerCase();
  return words.every((word) => text.includes(word));
}

/** The categories with only the books that match the query, each still in its easier-to-harder order. */
export function filterCategories(categories: ClassicCategory[], query: string): ClassicCategory[] {
  return categories.map((category) => ({ ...category, books: category.books.filter((book) => matchesClassic(book, query)) }));
}
