import { describe, expect, it } from "vitest";
import { textForListening } from "../shared/footnotes.ts";
import { chunksOf, evenLoudness, forVoice, makeClip, trimSilence, voiceSpeed, noteNumbers } from "../shared/speech-audio.ts";
import type { Speak } from "../shared/speech-audio.ts";

// One sample is one millisecond.
const RATE = 1000;
const tone = (ms: number, level = 0.5) => Float32Array.from({ length: ms }, (_, i) => (i % 2 === 0 ? level : -level));
const silence = (ms: number) => new Float32Array(ms);
const join = (...parts: Float32Array[]) => Float32Array.from(parts.flatMap((part) => [...part]));
const loudest = (audio: Float32Array) => audio.reduce((most, sample) => Math.max(most, Math.abs(sample)), 0);

describe("trimSilence", () => {
  it("should cut the silence round a sentence but keep the soft start and end of its words, and fade both cuts to nothing", () => {
    // A breathy "h", the sentence, the tail of an "s", and a "t" let go after a moment of nothing.
    const sentence = join(tone(40, 0.004), tone(400), tone(60, 0.004), silence(80), tone(20, 0.004));
    const trimmed = trimSilence(join(silence(300), sentence, silence(500)), RATE);
    expect(trimmed.length).toBeGreaterThanOrEqual(sentence.length + 60);
    expect(trimmed.length).toBeLessThanOrEqual(sentence.length + 60 + 20);
    expect(trimmed[0]).toBe(0);
    expect(trimmed.at(-1)).toBe(0);
  });

  it("should leave a pause inside the sentence alone, not take a hiss for the end of a word, and give a moment of silence for no voice at all", () => {
    const inside = join(silence(100), tone(200), silence(250), tone(200), silence(100));
    expect(trimSilence(inside, RATE).length).toBeGreaterThanOrEqual(650);
    expect(trimSilence(inside, RATE).length).toBeLessThanOrEqual(650 + 80);
    // A voice (or a decoder) whose silence is a hiss: louder than a soft consonant would have to be, and all of it cut.
    expect(trimSilence(join(tone(300, 0.003), tone(400), tone(500, 0.003)), RATE).length).toBeLessThanOrEqual(400 + 80);
    expect(trimSilence(silence(500), RATE).length).toBeLessThanOrEqual(60);
  });
});

describe("evenLoudness", () => {
  it("should bring a quiet clip and a loud one to the same loudness, whatever silence they hold, and never past full scale", () => {
    expect(loudest(evenLoudness(join(tone(300, 0.04), silence(700)), RATE))).toBeCloseTo(0.14, 3);
    expect(loudest(evenLoudness(tone(300, 0.3), RATE))).toBeCloseTo(0.14, 3);
  });

  it("should turn down the burst of a consonant and not the whole sentence for it", () => {
    // The voice's "p" and "t" stand many times above it: one sentence in five came out clearly quieter than the next.
    const burst = tone(3000, 0.04);
    burst[1500] = 0.9;
    const evened = evenLoudness(burst, RATE);
    expect(loudest(evened)).toBeLessThanOrEqual(0.8901);
    expect(Math.abs(evened[1500] ?? 0)).toBeCloseTo(0.89, 3);
    // The voice before it, after it and right beside it is within 1 dB (0.125) of every other clip's 0.14.
    for (const at of [20, 1490, 1510, 2980]) {
      expect(Math.abs(evened[at] ?? 0)).toBeGreaterThan(0.125);
      expect(Math.abs(evened[at] ?? 0)).toBeLessThanOrEqual(0.14);
    }
  });
});

describe("forVoice", () => {
  it("should take out the full stops that end nothing, which the voice would stop and drop its melody at", () => {
    expect(forVoice("Prof. Smith met J. R. R. Tolkien in St. Louis.")).toBe("Professor Smith met J R R Tolkien in Saint Louis.");
    expect(forVoice("E. A. Poe and \u00c9. Zola wrote them.")).toBe("E A Poe and \u00c9 Zola wrote them.");
    expect(forVoice("In St. Louis they talk of St. Petersburg.")).toBe("In Saint Louis they talk of Saint Petersburg.");
    expect(forVoice("Berkeley (1685\u20131753), cf. p. 12, e.g. the table.")).toBe("Berkeley (1685-1753), compare page 12, for example the table.");
    expect(forVoice("He paused . . . and went on... slowly.")).toBe("He paused \u2026 and went on\u2026 slowly.");
  });

  it("should keep the full stop a sentence really ends with, and leave ordinary text as it is", () => {
    expect(forVoice("It was signed by Martin Luther King Jr.")).toBe("It was signed by Martin Luther King Junior.");
    for (const text of ["So did I. Mary laughed at Plan A. Nobody else did.", "The Nellie, a cruising yawl, swung to her anchor.", "Mr. Kurtz was no. 1 at the station."]) {
      expect(forVoice(text)).toBe(text);
    }
  });

  // What the voice said before is in the comment: found by reading what goes to it for three books.
  it.each([
    // "sunt." with a full stop, and the sentence fell there.
    ["Mr. Neville St. Clair met Lord St. Simon near St. John's Wood.", "Mr. Neville Saint Clair met Lord Saint Simon near Saint John's Wood."],
    ["In 1887 Lord St. Simon married, and signed \u2018ROBERT ST. SIMON.\u2019", "In 1887 Lord Saint Simon married, and signed \u2018ROBERT SAINT SIMON.\u2019"],
    ["He lived at 221B Baker St. London was cold.", "He lived at 221B Baker Street. London was cold."],
    ["He walked down Baker St. and turned into Main St., near the church in Baker St.", "He walked down Baker Street and turned into Main Street, near the church in Baker Street."],
    // "chapter roman four", "V I", "vee", and "I" as the word.
    ["CHAPTER IV. IDEALISM", "CHAPTER 4. IDEALISM"],
    ["CHAPTER I. APPEARANCE AND REALITY", "CHAPTER 1. APPEARANCE AND REALITY"],
    ["CHAPTER X. ON OUR KNOWLEDGE OF UNIVERSALS", "CHAPTER 10. ON OUR KNOWLEDGE OF UNIVERSALS"],
    ["At the end of Chapter XI we return to Chapter IX; see also Chapter I, Part XLII and Act V.", "At the end of Chapter 11 we return to Chapter 9; see also Chapter 1, Part 42 and Act 5."],
    ["II. THE RED-HEADED LEAGUE", "2. THE RED-HEADED LEAGUE"],
    ["I. A SCANDAL IN BOHEMIA", "1. A SCANDAL IN BOHEMIA"],
    ["V. THE FIVE ORANGE PIPS", "5. THE FIVE ORANGE PIPS"],
    ["VI.", "6."],
    ["I.", "1."],
    // "Henry roman eight", and the full stop old books print after the numeral.
    ["the costume of Henry VIII., or Queen Elizabeth", "the costume of Henry the Eighth, or Queen Elizabeth"],
    ["George IV is said to have believed it, and John XXIII too.", "George the Fourth is said to have believed it, and John the Twenty-third too."],
    ["we may think of Charles I, of Charles I's head", "we may think of Charles the First, of Charles the First's head"],
    ["World War II ended.", "World War 2 ended."],
    // "pound four", "dollar eight point zero three".
    ["a salary of \u00a3 4 a week and $ 8.03 for boards", "a salary of \u00a34 a week and $8.03 for boards"],
    // "and see"; and the voice takes the full stop of "etc." away, also the one a sentence ends with.
    ["or tea, or coffee, &c.; not so much", "or tea, or coffee, et cetera; not so much"],
    ["smoothness, etc., which we associate. Roughness, etc.", "smoothness, et cetera, which we associate. Roughness, et cetera."],
  ])("should say %j as a reader would", (text, spoken) => {
    expect(forVoice(text)).toBe(spoken);
  });

  it("should leave alone the letters that only look like a Roman numeral", () => {
    for (const text of [
      // "I" after a name is far more often the word, and there is no telling here.
      "If I believe that Charles I died on the scaffold, I told Mary I was late.",
      "In the act I saw him, and for my part I agree with the Book I read.",
      "MIX IT. I DID. A CD, a DC and an MD in the CIVIC hall.",
      "Vitamin C, Malcolm X, Plan B and Section C are rated XXX.",
      "I. Asimov wrote it.",
    ]) {
      expect(forVoice(text)).toBe(text);
    }
    expect(forVoice("V. S. Naipaul and I. A. Richards wrote them.")).toBe("V S Naipaul and I A Richards wrote them.");
  });
});

describe("a footnote's number stuck to the text", () => {
  it.each([
    ["The boats were tied up along the quay.1 Later, most of them were sold.", "The boats were tied up along the quay. Later, most of them were sold."],
    ["They walked back to the village.12 The road was dry.", "They walked back to the village. The road was dry."],
    ['He called the plan "clear".3 He was wrong.', 'He called the plan "clear". He was wrong.'],
    ["He called the plan \u201cclear.\u201d3 He was wrong.", "He called the plan \u201cclear.\u201d He was wrong."],
    ["After the war,4 which lasted six years, prices fell.", "After the war, which lasted six years, prices fell."],
    ["The rule was old (see p. 4).5 Then it changed.", "The rule was old (see page 4). Then it changed."],
    ["It was paid for by the BBC.12 Nobody knew.", "It was paid for by the BBC. Nobody knew."],
    // A short last word with a capital, and capitals with stops: sentences end in them all the time.
    ["The city fell soon after the War.4 The rest fled.", "The city fell soon after the War. The rest fled."],
    ["She moved to the U.S.2 Her brother stayed.", "She moved to the U.S. Her brother stayed."],
    ["He joined the A.R.P.2 The wardens met on Fridays.", "He joined the A.R.P. The wardens met on Fridays."],
    // A raised digit of its own is a note's number too.
    ["The boats were tied up along the quay.\u00b9 Later, after the war,\u00b2 most of them were sold.", "The boats were tied up along the quay. Later, after the war, most of them were sold."],
    // As the page hands it over once the sentence is cut after the number.
    ["Was it true?6", "Was it true?"],
    ["The boats were tied up along the quay.1", "The boats were tied up along the quay."],
  ])("should not say the number in %j", (text, spoken) => {
    expect(forVoice(text)).toBe(spoken);
  });

  it("should leave in every number that may be a real one", () => {
    for (const text of [
      "Prices rose 3.5 percent that year.",
      "It was the No.1 rule of the house.",
      "They installed v1.2 last week.",
      "Plain H2O is enough.",
      "It ended in 1914.The next year was worse.",
      "Fig.2 shows the same curve.",
      "Section 2.1 The method",
      "The house was built in 1914. The family moved in a year later.",
      "The answer was 42. Nobody laughed.",
      // A decimal, a month, an article, a page, a part with a letter and a time: all may take a number.
      "It rose to 1914.5 Then it fell.",
      "They met on Jan.3 The talks failed in Sept.4 Nobody came.",
      "It is banned by Art.5 The court agreed.",
      "It is on p.4 The rest is lost.",
      "See Appendix A.1 The table is there.",
      "He left at 5 p.m.3 The door was shut.",
      "They paid 1,000 pounds, 4 shillings and x,2 more.",
      // No telling this from "web3 and" or "CO2 and": the book's file has to say that it is a note.
      "Prices rose2 and wages fell.",
    ]) {
      expect(noteNumbers(text), text).toEqual([]);
    }
  });

  it("should find the note numbers of a Bangla text, and leave the numbers that say something", () => {
    const found = (text: string) => noteNumbers(text).map((note) => [text.slice(note.start, note.end), note.ends]);
    expect(found("তিনি কলকাতা।১ তারপর শহরে,২ যেখানে নদী ছিল।’১২")).toEqual([["১", true], ["২", false], ["১২", true]]);
    for (const text of ["সকাল হল।১২ জন লোক এল।", "রাত,২৫ মার্চ, সব শেষ।", "সে এল।তারপর গেল।৩ লোক এল", "দাম ১২,৫০ টাকা", "১৯৭১ সালে", "শেষ হল।১৯৭১ সালে", "কোভিড১৯ রোগ", "১। প্রথম কথা"]) expect(found(text), text).toEqual([]);
    expect(forVoice("তিনি কলকাতা।১ তারপর গেলেন।")).toBe("তিনি কলকাতা। তারপর গেলেন।");
    // One that opens its note, and one that nobody could match: that may be the 2 of mc2, so it is said.
    const text = "নদী১২ বয়ে যায়, mc2 থাকে।";
    const noteRefs = [{ start: 3, end: 5, target: "n" }, { start: text.indexOf("2"), end: text.indexOf("2") + 1, target: "" }];
    expect(textForListening({ id: "b", type: "paragraph", page: 1, text, noteRefs })).toBe("নদী   বয়ে যায়, mc2 থাকে।");
  });

  it("should say where the number is and whether a sentence ends after it, for the splitter", () => {
    expect(noteNumbers("Was it true?6 Nobody asked.")).toEqual([{ start: 12, end: 13, ends: true }]);
    expect(noteNumbers("After the war,4 which lasted six years, the quay.12 Then")).toEqual([
      { start: 14, end: 15, ends: false },
      { start: 49, end: 51, ends: true },
    ]);
  });
});

describe("chunksOf", () => {
  it("should not take a breath after a title or an initial, where no sentence ends", () => {
    expect(chunksOf("He was seen by Mr. Holmes and by nobody else", 30)).toEqual(["He was seen by Mr. Holmes and", "by nobody else"]);
    expect(chunksOf("the safest position, where Dr. B. might be seen by them all", 40)).toEqual(["the safest position,", "where Dr. B. might be seen by them all"]);
    // A real end of a sentence is still the place.
    expect(chunksOf("He was seen by him. Holmes and nobody else", 30)).toEqual(["He was seen by him.", "Holmes and nobody else"]);
  });

  it.each([
    ["The long report was written by L.G. Pinnell and then read aloud to them", ["The long report was written by L.G Pinnell", "and then read aloud to them"]],
    ["At night all of the A.R.P. wardens came round and looked at every window", ["At night all of the A.R.P. wardens came round", "and looked at every window"]],
    ["By then she had moved to the U.S. in May and never came back to the house", ["By then she had moved to the U.S. in May and", "never came back to the house"]],
    // Where the sentence does end after a name with initials, the breath is taken.
    ["It was written long ago by J.R.R. Tolkien. Nobody in the room doubted it", ["It was written long ago by J.R.R Tolkien.", "Nobody in the room doubted it"]],
  ])("should take no breath inside the initials of %j", (text, pieces) => {
    expect(chunksOf(forVoice(text), 45)).toEqual(pieces);
  });
});

describe("makeClip", () => {
  /** Sound for each piece: 100 ms of the voice's own silence, a sample per character, 100 ms of silence. */
  const voice = (asked: string[]): Speak => async (text) => {
    asked.push(text);
    return { audio: join(silence(100), tone(text.length), silence(100)), sampleRate: RATE };
  };
  /** How long each silence inside `audio` lasts, in order. */
  const pauses = (audio: Float32Array): number[] => {
    const found: number[] = [];
    let quiet = 0;
    audio.forEach((sample, at) => {
      if (Math.abs(sample) < 0.01) quiet++;
      else {
        if (quiet > 50 && quiet < at) found.push(quiet);
        quiet = 0;
      }
    });
    return found;
  };
  const words = (word: string, count: number) => Array.from({ length: count }, () => word).join(" ");
  const long = `${words("word", 50)}, ${words("more", 50)}; ${words("last", 30)}.`;

  it("should read a long sentence in pieces and join them with a breath that fits the mark it was cut at", async () => {
    const asked: string[] = [];
    const clip = await makeClip(long, 1, voice(asked));
    expect(asked).toEqual([`${words("word", 50)},`, `${words("more", 50)};`, `${words("last", 30)}.`]);
    const [comma = 0, semicolon = 0, ...more] = pauses(clip.audio);
    expect(more).toEqual([]);
    expect(comma).toBeGreaterThanOrEqual(180);
    expect(comma).toBeLessThanOrEqual(200);
    expect(semicolon).toBeGreaterThanOrEqual(300);
    expect(semicolon).toBeLessThanOrEqual(320);
    // Every clip leaves at the same loudness, whatever the voice made it at.
    expect(loudest(clip.audio)).toBeGreaterThan(0.137);
    expect(loudest(clip.audio)).toBeLessThan(0.155);
  });

  it("should shorten the breaths when the voice reads faster", async () => {
    const [comma = 0, semicolon = 0] = pauses((await makeClip(long, 1.5, voice([]))).audio);
    expect(comma).toBeGreaterThanOrEqual(120);
    expect(comma).toBeLessThanOrEqual(140);
    expect(semicolon).toBeGreaterThanOrEqual(200);
    expect(semicolon).toBeLessThanOrEqual(220);
  });

  it("should hand the voice the text made ready for it, and not ask it to say marks alone", async () => {
    const asked: string[] = [];
    await makeClip("Prof. Smith said so.", 1, voice(asked));
    expect(asked).toEqual(["Professor Smith said so."]);
    const nothing = await makeClip("* * *", 1, voice(asked));
    expect(asked).toHaveLength(1);
    expect(nothing.audio.length / nothing.sampleRate).toBeLessThanOrEqual(0.06);
    expect(loudest(nothing.audio)).toBe(0);
  });
});

describe("voiceSpeed", () => {
  it("should have the voice talk faster itself, and leave slowing its own pace down to whoever plays the clip", () => {
    expect([0.6, 0.9, 1, 1.2, 1.5, 3].map(voiceSpeed)).toEqual([1, 1, 1, 1.2, 1.5, 2]);
  });
});
