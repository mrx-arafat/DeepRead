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
  /** What a reader may be looking for inside a volume kept whole. */
  includes?: string;
  words: number;
}

export const UNNAMED = "not named in this edition";
export const CLASSIC_LICENCE = "Public domain in the USA.";

export const classicSource = (id: string): string => `https://www.gutenberg.org/ebooks/${id}`;

/** Each collection runs from easier to harder English: judged by sentence and word length, then by how old it reads. */
export const COLLECTIONS: { name: string; books: Classic[] }[] = [
  {
    name: "Modern stories",
    books: [
      { id: "72890", title: "The Eternal Moment, and Other Stories", author: "E. M. Forster", translator: null, includes: "The Machine Stops", words: 40149 },
      { id: "40745", title: "Short Stories", author: "Fyodor Dostoevsky", translator: UNNAMED, includes: "Bobok; The Dream of a Ridiculous Man; The Heavenly Christmas Tree; The Peasant Marey", words: 83766 },
      { id: "13415", title: "The Lady with the Dog and Other Stories", author: "Anton Chekhov", translator: "Constance Garnett", includes: "The Black Monk", words: 74582 },
    ],
  },
  {
    name: "Strange and unsettling tales",
    books: [
      { id: "1952", title: "The Yellow Wallpaper", author: "Charlotte Perkins Gilman", translator: null, words: 9131 },
      { id: "375", title: "An Occurrence at Owl Creek Bridge", author: "Ambrose Bierce", translator: null, words: 6795 },
      { id: "11438", title: "The Willows", author: "Algernon Blackwood", translator: null, words: 22611 },
      { id: "31377", title: "Weird Tales, Volume 1", author: "E. T. A. Hoffmann", translator: "J. T. Bealby", includes: "The Sandman", words: 117378 },
    ],
  },
  {
    name: "Faith and vision",
    books: [
      { id: "13871", title: "The Practice of the Presence of God", author: "Brother Lawrence", translator: UNNAMED, words: 14126 },
      { id: "77576", title: "The Writings of the Apostolic Fathers", author: "Multiple authors", translator: "Alexander Roberts, James Donaldson, Frederick Crombie", includes: "The Epistle to Diognetus", words: 158874 },
      { id: "77935", title: "The Book of Enoch", author: "Anonymous", translator: "R. H. Charles", includes: "1 Enoch", words: 42386 },
      { id: "1911", title: "Concerning Christian Liberty", author: "Martin Luther", translator: UNNAMED, words: 21602 },
      { id: "41085", title: "The New Life (La Vita Nuova)", author: "Dante Alighieri", translator: "Dante Gabriel Rossetti", words: 27820 },
      { id: "30526", title: "Illustrations of the Book of Job", author: "William Blake", translator: null, words: 3142 },
      { id: "45315", title: "The Marriage of Heaven and Hell", author: "William Blake", translator: null, words: 7716 },
    ],
  },
];

export const findClassic = (id: string): Classic | undefined => COLLECTIONS.flatMap((collection) => collection.books).find((book) => book.id === id);
