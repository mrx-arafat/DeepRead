# Ask the book

Roadmap item: UX-06, passage-grounded questions.

## What the reader gets

1. **Ask** in the selection bar, and an Ask box at the end of each chapter.
2. An answer in the language of the question, with small numbered marks.
   Each mark is a line of the book that DeepRead found in the book itself.
   Tapping it opens that line, with the usual way back.
3. Follow-up questions in the same card.
4. The page edge: the closed book seen from its side, under the answer.
   A red ribbon is the reader's place, and the pages after it are shut, so only text up to the asked passage is used.
   "Open the rest (spoilers)" opens them for the next question, and each answer says which pages it used.
   Each line of the book has a numbered paper tab at its place, and a slip that shows the line with the words around it.
5. Ready questions before the first one, and up to two next questions after an answer, one tap each.
6. When the text does not answer, DeepRead says so and stops.
7. A finished thread stays with its passage.
   Save puts it in the Notebook, Remove deletes it.

## What a trial with the real model showed

Moby-Dick, 24 answers from Sonnet at medium effort, English, Bangla and Bangla typed in English letters.

- 68 of 68 quoted lines were in the paragraph they named, letter for letter.
- The questions about the ending, and about a person not met yet, got "the book does not say it in the pages read so far".
- First words came after 1.1 to 5.9 s.
- Searching earlier chapters with the words of the question failed both Bangla questions tried, because the book is in English.
  Asking the model first for words to look for took about 1.5 s and fixed both.
- Once, given pages that did not hold the answer, the model wrote its instructions into its answer.
  The server must not pass such text on.

"No spoilers" is a guarantee about the text that is sent.
The model may know a famous book, so the prompt also forbids telling what comes later, but that part is an instruction and not a proof.

## Contract

### Types (`shared/types.ts`)

```ts
export type AskScope = "read" | "book";
/** A line of the book under an answer. `quote` is the book's own text at `offset` of the block. */
export type AskSource = {
  chapterId: string; blockId: string; offset: number; quote: string;
  before: string; after: string;  // the words around it in the same block, with "…" where the block goes on
  part: number;                   // how far into its chapter it stands, 0 to 1
};
/** `answer` holds "[[1]]" where source 1 stands. Every mark has its source. */
export type AskTurn = { question: string; scope: AskScope; answer: string; sources: AskSource[] };
export type AskNote = NotePassage & { mode: "ask"; offset?: number; turns: AskTurn[]; saved?: true };
export type AskRequest = {
  bookId: string; chapterId: string; blockId: string; quote: string;
  question: string; scope: AskScope; history: { question: string; answer: string }[]; lang: LangCode;
};
```

Limits: question 500 characters, answer 4,000, 6 sources a turn, source quote 300, 8 turns a thread.
The note body limit rises from 64 KiB to 256 KiB, because Bangla takes three bytes a letter.

`ask` is not an `ExplainMode`.
Two asks are the same note only when their ids are the same, so two questions on one passage both stay.
A chapter's own Ask box makes a note with an empty `quote`, anchored to the chapter's last readable block.

### A note exists only after an answer

The card starts as a draft in the page's memory.
The note is stored when the first answer has finished, with the same id, so the card does not remount.
Nothing is ever asked again by a reload, a second device or a remounted card.
An interrupted or failed question stays in the box with Retry, and stored turns are untouched.

### `POST /api/ai/ask`

Server-sent events, in this order:

- `source` `{ n, chapterId, blockId, offset, quote, before, after, part }`, always before the mark that uses it.
- `delta` `{ text }`, where a mark is always whole: `[[1]]`.
- at most one `next` `{ questions }`: up to two questions the reader may want to ask next, of 80 characters at most.
  They are offered under the answer and never kept with the note.
- one `done` `{}` or `error` `{ message }`.

The server:

1. Checks the book, chapter, block, quote, question, scope and history.
2. Cuts the book at the end of the paragraph the asked passage ends in, for `read`.
   The page's own idea of progress is never used.
   Front and back matter stay out, unless the reader is in it.
3. Sends all the allowed text when it is at most 120,000 characters.
   Otherwise it sends the text around the passage, and earlier or later paragraphs found by search words the model names first.
   If that first step fails, the words of the question are used.
4. Numbers the paragraphs, asks, and reads marks `[[12: copied words]]` from the stream.
   A mark is held back until it is whole.
   Its words must be in a paragraph that was sent: the named one first, then any other.
   Case, spaces, quotation marks and dashes may differ.
   The quote that goes out is the book's own text.
   A mark that is not found is dropped, and the same line twice keeps its number.
5. Never sends half a mark, a paragraph number or its own instructions to the reader.

### Card (`src/reader/ask/AskCard.tsx`)

```ts
type AskCardProps = {
  note: AskNote;                 // `turns` is empty while it is a draft
  bookId: string;
  inline: boolean;               // phones: in the text, not the margin
  pages: BookMap;                // where each chapter stands in the book, 0 to 1 (shared/bookPlace.ts)
  here: number;                  // the ribbon: where the text for `read` ends
  chapterTitle: (chapterId: string) => string | undefined;
  onTurns: (note: AskNote, turns: AskTurn[]) => void;   // after each finished answer
  onSave: (note: AskNote, saved: boolean) => void;
  onRemove: (note: AskNote) => void;
  onOpenSource: (source: AskSource) => void;
  onBusy: (id: string, busy: boolean) => void;          // keeps its part of the page mounted
};
```

`AskAnswer.tsx` shows one turn's text with its marks, `AskSlip.tsx` one line of the book, and the Notebook uses both.
`PageEdge.tsx` draws the closed book with its ribbon and tabs.
It moves only `transform` and `opacity`, and stands still with reduced motion or on a slow device.

## Parts

| Part | Owns |
| --- | --- |
| Contract | `shared/*`, README, ROADMAP, this plan, review and browser checks |
| Server | `server/ask.ts`, `server/ask.test.ts`, `server/prompts.ts`, `server/routes-ai.ts`, `server/llm.ts`, `server/openrouter.ts`, the note check in `server/routes-books.ts`, their tests |
| Card | `src/reader/ask/*`, the stream reader in `src/api.ts`, their tests |
| Reader | `SelectionBar`, `ChapterText`, `ChapterSection`, `ReaderPage`, `useNotes`, `chunkWindow`, the Notebook files, their tests |

## Done when

- Real questions on a real model, in English and Bangla, answer through the running app, and each source opens the right line and comes back.
- `read` sends nothing past the asked passage: a test reads the prompt and proves it.
- A made-up quote never reaches the reader: a test proves it.
- Stop, Retry, no connection, no helper and the daily limit all leave the book readable and the question in the box.
- It fits from 320 to 1,440 px, in all three themes, by keyboard and by touch, and works on Safari 15.
- README and ROADMAP say what it does and what it does not promise.
