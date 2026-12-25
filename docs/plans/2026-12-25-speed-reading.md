# Speed reading

Status: COMPLETE
Approved: Yes (the plan and the look of the clickable prototype)
Type: Feature

## What the reader wants

The reader wants to practise reading faster inside their own books.
It is chosen in the Aa settings, like the theme or the layout.
It is not a button on the page, and nothing floats over the text.

A large review of the research (Rayner and others, 2016) found a trade-off between speed and understanding.
So the practice always shows both: how fast the reader went, and how much stayed.

## What the reader sees

### Choosing it

1. Aa has a new choice, **Reading mode**: Normal, Pacer, Skim, Flash.
2. Choosing Pacer or Flash shows the speed (words a minute), the reader's own measured speed, and **Start here**.
3. **Start here** closes the settings and begins at the line the reader is on.
4. Skim has no timer: it changes the page at once.
5. Normal turns all of it off.

### While reading

- **Pacer**: a mark moves through the real page, a few words at a time, and the page follows.
- **Flash**: the same words, one small group at a time, in the middle of the screen.
- **Skim**: the first sentence of each paragraph keeps its ink and the rest is softened. A press on a paragraph brings all of it back.
- The controls take the place of the top bar (or of the phone's dock) while a mode is on: back, pause, forward, slower, speed, faster, leave.
- While the mark moves, the bars step away. A press on the page pauses and brings them back.
- Keys: Space pauses, Left and Right step a sentence, Up and Down change the speed, Escape leaves.

### After a run

- A card in the page, under the last paragraph read, says how many words, how long and how fast.
- It offers **Check what stayed**: 3 questions about only the text of that run, from the AI helper.
- The Aa panel keeps a small chart of the runs: speed, and the share of questions answered right.
- The next speed is suggested from both: up a little when most answers were right, the same or down when not.

## Rules for all of it

- **The speed is honest.** 300 words a minute takes one minute for 300 words, pauses included.
- Listen and speed reading are never on together: starting one stops the other.
- Both layouts work: Scroll and Pages.
- At the end of the loaded text it waits for the next chapter and carries on, as Listen does.
- It pauses when the tab is hidden, when a word card, a panel or a dialog opens, and when the reader scrolls away.
- Softened text keeps at least 4.5:1 contrast on light, sepia and dark.
- A browser without `CSS.highlights` (Safari before 17.2) cannot show Pacer or Skim. There they are disabled with a reason, and Flash still works.
- Reduced motion: the mark jumps instead of gliding, and the page moves without smooth scrolling.
- Everything has a name for a screen reader, and every touch target is at least 44 px.

## Parts and who owns them

One owner for each file.
Nobody edits a file owned by someone else; ask the lead instead.

### Engine

Owns `src/reader/speed/pace.ts`, `src/reader/speed/usePacer.ts`, their tests, and the `LAYERS` list in `src/reader/textRanges.ts`.

```ts
// pace.ts: pure, no DOM
export const PACE = { min: 100, max: 800, step: 10, start: 250 } as const;
/** The words shown together: more of them at higher speeds (1 below 200, 2 below 400, 3 from 400). */
export function groupSize(wpm: number): 1 | 2 | 3;
/** One stop of the mark, as a place in its block's text. */
export type PaceStep = { blockId: string; start: number; end: number; words: number; ms: number };
/** A sentence's stops. Their `ms` add up to exactly words / wpm minutes; long words and sentence ends get a larger share. */
export function paceSteps(sentence: Sentence, wpm: number): PaceStep[];
export function countWords(text: string): number;

// usePacer.ts
export type Run = { words: number; ms: number; from: SentenceAt; to: SentenceAt };
export type Pacer = {
  active: boolean;
  playing: boolean;
  waiting: "opening" | "failed" | null;
  retry: () => void;
  /** What the mark is on now, for Flash and for screen readers. */
  step: (PaceStep & { text: string }) | null;
  away: "above" | "below" | null;
  showPlace: () => void;
  toggle: () => void;
  pause: () => void;
  next: () => void;
  previous: () => void;
  startAt: (blockId: string, offset?: number) => void;
  startAtLine: (blockId: string, line: number) => void;
  /** Ends the run and returns what was read, or null when nothing was. */
  stop: () => Run | null;
};
export function usePacer(blocks: Block[], wpm: number, nextChapter: NextChapter, options: { paint: boolean }): Pacer;
```

- The mark is the highlight `dr-pace`. It must be added to `LAYERS`, or it is painted under the reader's own highlights.
- `useListen.ts` is not changed. Share its exported helpers.
- `Run` counts only words the mark finished and only time it was moving.

### Practice

Owns `src/reader/speed/practice.ts`, `src/reader/speed/useSpeedCheck.ts`, their tests, `server/prompts.ts`, `server/routes-ai.ts`, `shared/types.ts`, `src/api.ts`, and the server tests for the new request.

```ts
// practice.ts: kept on this device, for this reader
export type SpeedRun = { at: number; bookId: string; mode: "measure" | "pacer" | "flash"; words: number; ms: number; wpm: number; right?: number; asked?: number };
export function speedRuns(): SpeedRun[];               // newest last, at most 60 kept
export function saveRun(run: Omit<SpeedRun, "wpm">): SpeedRun | null;  // null under 50 words: too short to mean anything
export function scoreRun(at: number, right: number, asked: number): void;
export function ownSpeed(runs: SpeedRun[]): number | null;       // from "measure" runs
export function suggestedSpeed(runs: SpeedRun[]): number | null; // a multiple of 10 within PACE
export function useSpeedRuns(): SpeedRun[];

// useSpeedCheck.ts
export type SpeedCheck = { status: "idle" | "loading" | "ready" | "error"; questions: QuizQuestion[]; error: string | null; ask: () => void };
export function useSpeedCheck(request: { bookId: string; chapterId: string; from: SentenceAt; to: SentenceAt; lang: LangCode } | null): SpeedCheck;
```

- The questions come from the same helper, quiz checks, cache and daily limit as the chapter quiz, but only from the text between `from` and `to`.
- A run over a chapter's end asks about its last chapter with enough text.

### Reader

Owns `src/prefs.ts`, `src/reader/ReadingSettings.tsx`, `src/reader/ReaderPage.tsx`, `src/reader/ReaderDock.tsx`, `src/reader/speed/skim.ts`, `src/reader/speed/useSkim.ts`, every new component in `src/reader/speed/`, the new `src/reader/speed/speed.css`, `src/styles.css`, `src/reader/phone.css`, and their tests.

```ts
// prefs.ts
export const READING_MODES = ["normal", "pacer", "skim", "flash"] as const;
// Prefs gains: readingMode (default "normal") and pace (default PACE.start, clamped to PACE and rounded to its step)

// skim.ts: pure
/** What Skim softens: all but the first sentence of each paragraph longer than one sentence. Never headings, quotes or lists. */
export function softenedSpans(blocks: Block[]): { blockId: string; span: Span }[];

// useSkim.ts
export function useSkim(on: boolean, blocks: Block[]): { opened: ReadonlySet<string>; toggleBlock: (blockId: string) => void };
```

- Skim paints with the highlight `dr-soft` (a colour, since highlights cannot change opacity) and paints again on `subscribeMounts`.
- `ReaderPage.tsx` is near its size limit: keep the wiring to a few lines and put the rest in `src/reader/speed/`.

## The look

The approved prototype decides the look, and the app's own tokens, fonts and components carry it.

- **Aa**: Reading mode is the first choice in the panel, above Theme, with a small drawing for each mode. Speed, own speed, **Start here**, **Find my speed** and the practice chart show under it only for Pacer and Flash.
- **Computer**: the top bar becomes Leave, then back, pause and forward in the middle, then the time left and the speed with its unit, then Aa.
- **Phone**: the dock becomes Leave, back, play, forward and the speed. While the mark moves the dock shows only "Press the page to pause".
- **Flash**: the words stand in the middle of an empty page between two short lines. On pause the whole sentence shows under them, so nothing missed is lost.
- **Find my speed**: a pen line across the page says "Stop here", about 150 to 200 words on, at the end of a paragraph. The bar has **Done**.
- **Run card**: in the page under the last paragraph read. It scrolls into view by itself. One question at a time, the right answer named in words and not only by colour.
- **Chart**: one line for speed, and under each run a column of 3 dots, filled for each right answer. One scale only. A press on a run says its date, speed and answers in words.

### The pieces

```ts
// Engine: src/reader/speed/SpeedBar.tsx, FlashStage.tsx, speed-bar.css
export type SpeedBarProps = {
  place: "top" | "dock"; mode: "pacer" | "flash" | "skim" | "measure"; playing: boolean; wpm: number; minutesLeft: number | null;
  /** A line in the bar's own place: waiting for the next chapter (with a retry), or the way back to the mark. Never a floating box. */
  note: { text: string; action?: { label: string; run: () => void } } | null;
  onToggle: () => void; onPrevious: () => void; onNext: () => void; onPace: (wpm: number) => void; onLeave: () => void; onDone: () => void;
  playRef: Ref<HTMLButtonElement>; settings: ReactNode;
};
export function FlashStage(props: { text: string; sentence: string; paused: boolean; onPress: () => void }): ReactNode;

// Practice: src/reader/speed/RunCard.tsx, PracticeChart.tsx, practice.css
export function RunCard(props: { run: SpeedRun; check: SpeedCheck; onStartAt: (wpm: number) => void; onShowPractice: () => void; onClose: () => void }): ReactNode;
export function PracticeChart(props: { runs: SpeedRun[] }): ReactNode;

// Reader: src/reader/speed/SpeedSettings.tsx (inside Aa), useSpeedReading.ts (the one hook ReaderPage mounts), and all the wiring
```

## Order

- [x] 1. Clickable prototype, shown to the owner (lead).
- [x] 2. Engine, Practice, and the parts of Reader that the look cannot change: prefs and skim (workers, at the same time as 1).
- [x] 3. The owner's answer on the prototype.
- [x] 4. The settings, the bar, the run card, the chart and Flash in the app (all three workers, see The look).
- [x] 5. Checked in a real browser: Scroll and Pages, light, sepia and dark, 320 px and desktop, keyboard only (lead).
- [x] 6. README, roadmap and this file say what was built.

## Where the build differs from this plan

The interfaces above are the ones the work started from; the code is the truth.

- `src/reader/usePages.ts` and `src/reader/paging.ts` changed too: a press on Flash turns no page, and the card after a run stays whole on a page that has room for it. A longer card runs on over the pages, with its buttons whole.
- `src/reader/bringIn.ts` is new. The Ask card and the run card share it to bring themselves into view.
- In Pages, a sentence that would run over the edge of the page turns the page at its start, as Listen does.
- A press that pauses does nothing else: it opens no word card, and the keyboard goes to Play.
- When the reader scrolls away, the run pauses and the bar offers **Back to the mark**.
- On a phone held sideways, Flash uses smaller words so that the sentence stays above the bar.

## Not checked yet

- A physical phone, and VoiceOver or TalkBack.
- Questions from the live helper's model on a real book.
