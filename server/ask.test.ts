// What of a book is sent for a question, whether a quoted line is really in it, and what the reader gets of the model's reply.
import { Hono } from "hono";
import { describe, expect, it } from "vitest";
import { partOfChapter } from "../shared/bookPlace.ts";
import { MAX_ASK_ANSWER_CHARS, MAX_ASK_AROUND_CHARS, MAX_ASK_NEXT_CHARS, MAX_ASK_SOURCE_CHARS } from "../shared/types.ts";
import type { AskSource, Block, Chapter, ParsedBook, SectionKind } from "../shared/types.ts";
import type { Ai, AiAccess } from "./ai.ts";
import type { AppEnv } from "./app-env.ts";
import { answerQuestion, askPassage, chooseParagraphs, createAskReader, findQuote } from "./ask.ts";
import type { AskEvent, AskParagraph, AskQuestion } from "./ask.ts";
import type { Library } from "./library.ts";
import { LlmError } from "./llm.ts";
import type { Llm, LlmRequest } from "./llm.ts";
import { aiRoutes } from "./routes-ai.ts";
import type { SignedIn } from "./sessions.ts";

// Four answers Sonnet gave about Moby-Dick in the trial, as it wrote them, and the paragraphs of the book they quote.
const MOBY: {
  paragraphs: { chapterId: string; chapterTitle: string; blockId: string; text: string }[];
  answers: { name: string; question: string; text: string; quotes: string[] }[];
} = {
  paragraphs: [
    {"chapterId":"c11","chapterTitle":"CHAPTER II.","blockId":"c11-b3","text":"I stuffed a shirt or two into my old carpet-bag, tucked it under my arm, and started for Cape Horn and the Pacific. Quitting the good city of old Manhatto, I duly arrived in New Bedford. It was on a Saturday night in December. Much was I disappointed upon learning that the little packet for Nantucket had already sailed, and that no way of reaching that place would offer, till the following Monday."},
    {"chapterId":"c45","chapterTitle":"CHAPTER XXXVI.","blockId":"c45-b35","text":"\u201CWho told thee that?\u201D cried Ahab; then pausing, \u201CAye, Starbuck; aye, my hearties all round; it was Moby Dick that dismasted me; Moby Dick that brought me to this dead stump I stand on now. Aye, aye,\u201D he shouted with a terrific, loud, animal sob, like that of a heart-stricken moose; \u201CAye, aye! it was that accursed white whale that razeed me; made a poor pegging lubber of me for ever and a day!\u201D Then tossing both arms, with measureless imprecations he shouted out: \u201CAye, aye! and I\u2019ll chase him round Good Hope, and round the Horn, and round the Norway Maelstrom, and round perdition\u2019s flames before I give him up. And this is what ye have shipped for, men! to chase that white whale on both sides of land, and over all sides of earth, till he spouts black blood and rolls fin out. What say ye, men, will ye splice hands on it, now? I think ye do look brave.\u201D"},
    {"chapterId":"c50","chapterTitle":"CHAPTER XLI.","blockId":"c50-b22","text":"It is not probable that this monomania in him took its instant rise at the precise time of his bodily dismemberment. Then, in darting at the monster, knife in hand, he had but given loose to a sudden, passionate, corporal animosity; and when he received the stroke that tore him, he probably but felt the agonizing bodily laceration, but nothing more. Yet, when by this collision forced to turn towards home, and for long months of days and weeks, Ahab and anguish lay stretched together in one hammock, rounding in mid winter that dreary, howling Patagonian Cape; then it was, that his torn body and gashed soul bled into one another; and so interfusing, made him mad. That it was only then, on the homeward voyage, after the encounter, that the final monomania seized him, seems all but certain from the fact that, at intervals during the passage, he was a raving lunatic; and, though unlimbed of a leg, yet such vital strength yet lurked in his Egyptian chest, and was moreover intensified by his delirium, that his mates were forced to lace him fast, even there, as he sailed, raving in his hammock. In a strait-jacket, he swung to the mad rockings of the gales. And, when running into more sufferable latitudes, the ship, with mild stun\u2019sails spread, floated across the tranquil tropics, and, to all appearances, the old man\u2019s delirium seemed left behind him with the Cape Horn swells, and he came forth from his dark den into the blessed light and air; even then, when he bore that firm, collected front, however pale, and issued his calm orders once again; and his mates thanked God the direful madness was now gone; even then, Ahab, in his hidden self, raved on. Human madness is oftentimes a cunning and most feline thing. When you think it fled, it may have but become transfigured into some still subtler form. Ahab\u2019s full lunacy subsided not, but deepeningly contracted; like the unabated Hudson, when that noble Northman flows narrowly, but unfathomably through the Highland gorge. But, as in his narrow-flowing monomania, not one jot of Ahab\u2019s broad madness had been left behind; so in that broad madness, not one jot of his great natural intellect had perished. That before living agent, now became the living instrument. If such a furious trope may stand, his special lunacy stormed his general sanity, and carried it, and turned all its concentred cannon upon its own mad mark; so that far from having lost his strength, Ahab, to that one end, did now possess a thousand fold more potency than ever he had sanely brought to bear upon any one reasonable object."},
    {"chapterId":"c50","chapterTitle":"CHAPTER XLI.","blockId":"c50-b21","text":"His three boats stove around him, and oars and men both whirling in the eddies; one captain, seizing the line-knife from his broken prow, had dashed at the whale, as an Arkansas duellist at his foe, blindly seeking with a six inch blade to reach the fathom-deep life of the whale. That captain was Ahab. And then it was, that suddenly sweeping his sickle-shaped lower jaw beneath him, Moby Dick had reaped away Ahab\u2019s leg, as a mower a blade of grass in the field. No turbaned Turk, no hired Venetian or Malay, could have smote him with more seeming malice. Small reason was there to doubt, then, that ever since that almost fatal encounter, Ahab had cherished a wild vindictiveness against the whale, all the more fell for that in his frantic morbidness he at last came to identify with him, not only all his bodily woes, but all his intellectual and spiritual exasperations. The White Whale swam before him as the monomaniac incarnation of all those malicious agencies which some deep men feel eating in them, till they are left living on with half a heart and half a lung. That intangible malignity which has been from the beginning; to whose dominion even the modern Christians ascribe one-half of the worlds; which the ancient Ophites of the east reverenced in their statue devil;\u2014Ahab did not fall down and worship it like them; but deliriously transferring its idea to the abhorred white whale, he pitted himself, all mutilated, against it. All that most maddens and torments; all that stirs up the lees of things; all truth with malice in it; all that cracks the sinews and cakes the brain; all the subtle demonisms of life and thought; all evil, to crazy Ahab, were visibly personified, and made practically assailable in Moby Dick. He piled upon the whale\u2019s white hump the sum of all the general rage and hate felt by his whole race from Adam down; and then, as if his chest had been a mortar, he burst his hot heart\u2019s shell upon it."},
    {"chapterId":"c45","chapterTitle":"CHAPTER XXXVI.","blockId":"c45-b42","text":"\u201CHark ye yet again,\u2014the little lower layer. All visible objects, man, are but as pasteboard masks. But in each event\u2014in the living act, the undoubted deed\u2014there, some unknown but still reasoning thing puts forth the mouldings of its features from behind the unreasoning mask. If man will strike, strike through the mask! How can the prisoner reach outside except by thrusting through the wall? To me, the white whale is that wall, shoved near to me. Sometimes I think there\u2019s naught beyond. But \u2019tis enough. He tasks me; he heaps me; I see in him outrageous strength, with an inscrutable malice sinewing it. That inscrutable thing is chiefly what I hate; and be the white whale agent, or be the white whale principal, I will wreak that hate upon him. Talk not to me of blasphemy, man; I\u2019d strike the sun if it insulted me. For could the sun do that, then could I do the other; since there is ever a sort of fair play herein, jealousy presiding over all creations. But not my master, man, is even that fair play. Who\u2019s over me? Truth hath no confines. Take off thine eye! more intolerable than fiends\u2019 glarings is a doltish stare! So, so; thou reddenest and palest; my heat has melted thee to anger-glow. But look ye, Starbuck, what is said in heat, that thing unsays itself. There are men from whom warm words are small indignity. I meant not to incense thee. Let it go. Look! see yonder Turkish cheeks of spotted tawn\u2014living, breathing pictures painted by the sun. The Pagan leopards\u2014the unrecking and unworshipping things, that live; and seek, and give no reasons for the torrid life they feel! The crew, man, the crew! Are they not one and all with Ahab, in this matter of the whale? See Stubb! he laughs! See yonder Chilian! he snorts to think of it. Stand up amid the general hurricane, thy one tost sapling cannot, Starbuck! And what is it? Reckon it. \u2019Tis but to help strike a fin; no wondrous feat for Starbuck. What is it more? From this one poor hunt, then, the best lance out of all Nantucket, surely he will not hang back, when every foremast-hand has clutched a whetstone? Ah! constrainings seize thee; I see! the billow lifts thee! Speak, but speak!\u2014Aye, aye! thy silence, then, that voices thee. (Aside) Something shot from my dilated nostrils, he has inhaled it in his lungs. Starbuck now is mine; cannot oppose me now, without rebellion.\u201D"},
    {"chapterId":"c10","chapterTitle":"CHAPTER I.","blockId":"c10-b16","text":"Chief among these motives was the overwhelming idea of the great whale himself. Such a portentous and mysterious monster roused all my curiosity. Then the wild and distant seas where he rolled his island bulk; the undeliverable, nameless perils of the whale; these, with all the attending marvels of a thousand Patagonian sights and sounds, helped to sway me to my wish. With other men, perhaps, such things would not have been inducements; but as for me, I am tormented with an everlasting itch for things remote. I love to sail forbidden seas, and land on barbarous coasts. Not ignoring what is good, I am quick to perceive a horror, and could still be social with it\u2014would they let me\u2014since it is but well to be on friendly terms with all the inmates of the place one lodges in."},
    {"chapterId":"c11","chapterTitle":"CHAPTER II.","blockId":"c11-b9","text":"Moving on, I at last came to a dim sort of light not far from the docks, and heard a forlorn creaking in the air; and looking up, saw a swinging sign over the door with a white painting upon it, faintly representing a tall straight jet of misty spray, and these words underneath\u2014\u201CThe Spouter-Inn:\u2014Peter Coffin.\u201D"},
    {"chapterId":"c12","chapterTitle":"CHAPTER III.","blockId":"c12-b62","text":"All these queer proceedings increased my uncomfortableness, and seeing him now exhibiting strong symptoms of concluding his business operations, and jumping into bed with me, I thought it was high time, now or never, before the light was put out, to break the spell in which I had so long been bound."},
    {"chapterId":"c14","chapterTitle":"CHAPTER V.","blockId":"c14-b11","text":"We will not speak of all Queequeg\u2019s peculiarities here; how he eschewed coffee and hot rolls, and applied his undivided attention to beefsteaks, done rare. Enough, that when breakfast was over he withdrew like the rest into the public room, lighted his tomahawk-pipe, and was sitting there quietly digesting and smoking with his inseparable hat on, when I sallied out for a stroll."},
  ],
  answers: [
    {"name":"sel-en","question":"Why is he disappointed?","text":"He is disappointed because the small boat to Nantucket had already left. [[1: the little packet for Nantucket had already sailed]] He cannot get there until the following Monday, although he arrived on a Saturday night. [[1: no way of reaching that place would offer, till the following Monday]]\n\nOutside the book: a \"packet\" is a boat that regularly carries passengers and mail on a fixed route.","quotes":["the little packet for Nantucket had already sailed","no way of reaching that place would offer, till the following Monday"]},
    {"name":"sel-bn","question":"সে কেন হতাশ হলো?","text":"সে হতাশ হলো কারণ ন্যানটাকেট যাওয়ার ছোট ডাক-জাহাজটি আগেই ছেড়ে গিয়েছিল [[1: the little packet for Nantucket had already sailed]]। পরের সোমবারের আগে সেখানে পৌঁছানোর আর কোনো উপায় ছিল না [[1: no way of reaching that place would offer, till the following Monday]]। সে পৌঁছেছিল শনিবার রাতে, তাই তাকে অপেক্ষা করতে হবে [[1: It was on a Saturday night in December]]।\n\nOutside the book: \"packet\" হলো নিয়মিত পথে যাত্রী ও ডাক বহনকারী ছোট জাহাজ।","quotes":["the little packet for Nantucket had already sailed","no way of reaching that place would offer, till the following Monday","It was on a Saturday night in December"]},
    {"name":"far-ahab-bn","question":"আহাব কেন সাদা তিমিকে ঘৃণা করে?","text":"মূল কারণ হলো, মবি ডিক আহাবের একটি পা কেড়ে নিয়েছে। [[2: it was Moby Dick that dismasted me; Moby Dick that brought me to this dead stump]]\n\nকিন্তু ঘৃণাটা শুধু পা হারানোর জন্য নয়। বাড়ি ফেরার দীর্ঘ পথে তার শরীরের যন্ত্রণা আর মনের ক্ষত মিশে গিয়ে তাকে পাগল করে তোলে। [[3: his torn body and gashed soul bled into one another; and so interfusing, made him mad.]]\n\nএরপর সে তিমিটাকে পৃথিবীর সব অশুভের **জীবন্ত রূপ** হিসেবে দেখতে থাকে। [[4: all evil, to crazy Ahab, were visibly personified, and made practically assailable in Moby Dick.]]\n\nআহাবের চোখে তিমিটার ভেতরে এক রহস্যময় হিংসা আছে, আর সেটাকেই সে সবচেয়ে বেশি ঘৃণা করে। [[5: I see in him outrageous strength, with an inscrutable malice sinewing it.]]","quotes":["it was Moby Dick that dismasted me; Moby Dick that brought me to this dead stump","his torn body and gashed soul bled into one another; and so interfusing, made him mad.","all evil, to crazy Ahab, were visibly personified, and made practically assailable in Moby Dick.","I see in him outrageous strength, with an inscrutable malice sinewing it."]},
    {"name":"so-far","question":"What has happened so far?","text":"Ishmael, the narrator, has decided to go whaling and is staying at an inn on the way. He was drawn mostly by [[6: the overwhelming idea of the great whale himself]]. He found cheap lodging at [[7: \u201CThe Spouter-Inn:\u2014Peter Coffin.\u201D]]\n\nThere he ate supper and noticed a quiet, strong sailor named Bulkington. Later, he watched a stranger worship a small wooden idol and then get ready for [[8: jumping into bed with me, I thought it was high time]]. The text suggests this bedfellow was Queequeg.\n\nThe next morning, Ishmael had breakfast with a group of shy whalemen. Queequeg calmly used his harpoon to take beefsteaks. After breakfast, Ishmael [[9: sallied out for a stroll]].","quotes":["the overwhelming idea of the great whale himself","\u201CThe Spouter-Inn:\u2014Peter Coffin.\u201D","jumping into bed with me, I thought it was high time","sallied out for a stroll"]},
  ],
};

// Each chapter here has only the paragraphs the answers quote.
const mobyParagraphs: AskParagraph[] = MOBY.paragraphs.map((p) => ({
  chapter: { id: p.chapterId, title: p.chapterTitle, blocks: MOBY.paragraphs.filter((other) => other.chapterId === p.chapterId).map((other) => ({ id: other.blockId, text: other.text })) },
  block: { id: p.blockId, text: p.text },
}));

const para = (id: string, text: string, more: Partial<Block> = {}): Block => ({ id, type: "paragraph", text, page: 1, ...more });
const chapter = (id: string, blocks: Block[], kind?: SectionKind): Chapter => ({ id, title: `Chapter ${id}`, ...(kind ? { kind } : {}), startPage: 1, endPage: 1, blocks });
const bookOf = (chapters: Chapter[]): ParsedBook => ({ title: "A Book", author: "A. Writer", pageCount: 1, warnings: [], chapters });
const ids = (paragraphs: AskParagraph[] | undefined) => paragraphs?.map((p) => p.block.id);
/** One chapter, "c1", with these paragraphs "b1", "b2" and so on. */
function lines(...texts: string[]): AskParagraph[] {
  const blocks = texts.map((text, at) => ({ id: `b${at + 1}`, text }));
  return blocks.map((block) => ({ chapter: { id: "c1", title: "One", blocks }, block }));
}

/** What the reader is sent when the model's reply arrives in these pieces. `asked` are the questions of the thread. */
function read(paragraphs: AskParagraph[], pieces: string[], asked: string[] = []) {
  const reader = createAskReader(paragraphs, asked);
  const events: AskEvent[] = [];
  for (const piece of pieces) events.push(...reader.push(piece));
  events.push(...reader.end());
  const sources: (AskSource & { n: number })[] = [];
  let text = "";
  let next: string[] | undefined;
  // Thousands of pieces come by here, and an expect() for each takes as long as reading them: it is asked where one is wrong.
  for (const [at, one] of events.entries()) {
    if (one.event === "source") sources.push(one.data);
    else if (one.event === "next") {
      // The questions an answer leads on to come once, with nothing after them.
      if (at !== events.length - 1) expect(at).toBe(events.length - 1);
      next = one.data.questions;
    } else {
      // A mark is whole in the piece that brings it, and its source came before it.
      const rest = one.data.text.replace(/\[\[\d+\]\]/g, "");
      if (/\[\[|\]\]/.test(rest)) expect(rest).not.toMatch(/\[\[|\]\]/);
      for (const mark of one.data.text.matchAll(/\[\[(\d+)\]\]/g)) {
        if (!sources.some((s) => s.n === Number(mark[1]))) expect(sources.map((s) => s.n)).toContain(Number(mark[1]));
      }
      text += one.data.text;
    }
  }
  return { text, sources, next, answered: reader.answered, events };
}

describe("askPassage", () => {
  const book = bookOf([
    chapter("f", [para("f1", "Title page.")], "front"),
    chapter("a", [para("a1", "Alpha one."), para("a2", "Alpha two.")]),
    chapter("b", [para("b1", "First line here."), para("b2", "Second line there."), para("b3", "Third line."), para("b4", "Fourth line.")]),
    chapter("c", [para("c1", "The ending.")], "body"),
    chapter("z", [para("z1", "The licence.")], "back"),
  ]);
  const b = book.chapters[2]!;

  it("should end the text at the block that holds the end of the asked words, and send that block whole", () => {
    // The words run from the first paragraph into the second: the second is the last one sent, to its end.
    const across = { blockId: "b1", quote: "line here.\n\nSecond line", offset: 6 };
    expect(ids(askPassage(book, b, across, "read")?.paragraphs)).toEqual(["a1", "a2", "b1", "b2"]);
    expect(askPassage(book, b, across, "read")?.at).toBe(3);
    // A note kept before offsets were kept finds its words without one.
    expect(ids(askPassage(book, b, { blockId: "b1", quote: across.quote }, "read")?.paragraphs)).toEqual(["a1", "a2", "b1", "b2"]);
    expect(ids(askPassage(book, b, { blockId: "b1", quote: "First", offset: 0 }, "read")?.paragraphs)).toEqual(["a1", "a2", "b1"]);
    // The chapter's own Ask box has no words: the block it names is the end.
    expect(ids(askPassage(book, b, { blockId: "b3", quote: "" }, "read")?.paragraphs)).toEqual(["a1", "a2", "b1", "b2", "b3"]);
  });

  it("should send the whole book for the scope book, and keep where the passage is", () => {
    const whole = askPassage(book, b, { blockId: "b2", quote: "Second", offset: 0 }, "book");
    expect(ids(whole?.paragraphs)).toEqual(["a1", "a2", "b1", "b2", "b3", "b4", "c1"]);
    expect(whole?.at).toBe(3);
  });

  it("should refuse a block or words that are not there", () => {
    expect(askPassage(book, b, { blockId: "b9", quote: "" }, "read")).toBeNull();
    expect(askPassage(book, b, { blockId: "b9", quote: "First" }, "read")).toBeNull();
    expect(askPassage(book, b, { blockId: "b1", quote: "words the book never had" }, "read")).toBeNull();
    expect(askPassage(book, b, { blockId: "b1", quote: "line here.\n\nNot the second line", offset: 6 }, "read")).toBeNull();
  });

  it("should never send hidden blocks or images, keep front and back matter out unless the reader is in it, and count a book without kinds as body", () => {
    const mixed = bookOf([
      chapter("f", [para("f1", "Title page."), para("f2", "Dedication.")], "front"),
      chapter("a", [para("a1", "Seen."), para("a2", "Running head.", { hidden: true }), para("a3", "", { type: "image" }), para("a4", "   "), para("a5", "Seen too.")]),
      chapter("z", [para("z1", "The licence.")], "back"),
    ]);
    expect(ids(askPassage(mixed, mixed.chapters[1]!, { blockId: "a5", quote: "" }, "read")?.paragraphs)).toEqual(["a1", "a5"]);
    expect(ids(askPassage(mixed, mixed.chapters[1]!, { blockId: "a5", quote: "" }, "book")?.paragraphs)).toEqual(["a1", "a5"]);
    // An image can be where a chapter's own question is anchored; it ends the text and is not sent.
    expect(ids(askPassage(mixed, mixed.chapters[1]!, { blockId: "a3", quote: "" }, "read")?.paragraphs)).toEqual(["a1"]);
    expect(ids(askPassage(mixed, mixed.chapters[0]!, { blockId: "f1", quote: "Title", offset: 0 }, "read")?.paragraphs)).toEqual(["f1"]);
    expect(ids(askPassage(mixed, mixed.chapters[2]!, { blockId: "z1", quote: "" }, "read")?.paragraphs)).toEqual(["a1", "a5", "z1"]);
    // Nothing readable at or before the passage: there is no text to answer from.
    expect(askPassage(mixed, mixed.chapters[0]!, { blockId: "f1", quote: "" }, "read")?.paragraphs).toHaveLength(1);
    expect(askPassage(bookOf([chapter("i", [para("i1", "", { type: "image" })])]), chapter("i", [para("i1", "", { type: "image" })]), { blockId: "i1", quote: "" }, "read")).toBeNull();
  });
});

// A book too long to send whole: 6 chapters of 80 paragraphs of 500 characters, 240,000 in all. Each paragraph begins
// with its own id, and a few say something the others do not.
const long = (() => {
  const filler = "the sea was calm and the ship went on its way ".repeat(11);
  const text = (id: string, special = "") => `${id} ${special} ${filler}`.slice(0, 500);
  const special: Record<string, string> = {
    "c1-p10": "They came from Kokovoko, an island far away.",
    "c2-p30": "The Whales were near.",
    "c2-p50": "A narwhale is not one of them.",
    "c3-p20": "বিকাল হয়ে গেল।",
    "c3-p60": "কালকে জাহাজ ছাড়বে।",
  };
  return bookOf(
    Array.from({ length: 6 }, (_, c) =>
      chapter(`c${c + 1}`, Array.from({ length: 80 }, (_, p) => para(`c${c + 1}-p${p + 1}`, text(`c${c + 1}-p${p + 1}`, special[`c${c + 1}-p${p + 1}`])))),
    ),
  );
})();

describe("chooseParagraphs", () => {
  const passage = askPassage(long, long.chapters[5]!, { blockId: "c6-p40", quote: "" }, "read")!;

  it("should send everything when the text is short enough", () => {
    const short = askPassage(long, long.chapters[1]!, { blockId: "c2-p80", quote: "" }, "read")!;
    expect(chooseParagraphs(short, ["kokovoko"])).toHaveLength(160);
  });

  it("should send the pages before the passage and those the search words find, in reading order, when the text is too long", () => {
    const chosen = ids(chooseParagraphs(passage, ["kokovoko"]))!;
    // Near: back from the passage, over the chapter's start into the one before.
    expect(chosen).toEqual(expect.arrayContaining(["c6-p40", "c6-p1", "c5-p80"]));
    // Far: the paragraph with the word, and the one on each side of it.
    expect(chosen).toEqual(expect.arrayContaining(["c1-p9", "c1-p10", "c1-p11"]));
    expect(chosen).not.toContain("c1-p13");
    expect(chosen).not.toContain("c3-p40");
    expect(chosen.length).toBeLessThan(80);
    const order = passage.paragraphs.map((p) => p.block.id);
    expect(chosen).toEqual([...chosen].sort((x, y) => order.indexOf(x) - order.indexOf(y)));
  });

  it("should match a search word at a word's start in any script and any case, with its endings", () => {
    const found = (word: string) => ids(chooseParagraphs(passage, [word]))!;
    // A plural and a capital letter match; the word inside another does not.
    expect(found("whale")).toContain("c2-p30");
    expect(found("whale")).not.toContain("c2-p50");
    // কাল starts কালকে. In বিকাল it comes after a vowel sign, in the middle of the word.
    expect(found("কাল")).toContain("c3-p60");
    expect(found("কাল")).not.toContain("c3-p20");
  });
});

describe("findQuote", () => {
  it("should find copied words where case, spaces, quotation marks and dashes differ, in the named paragraph first", () => {
    const paragraphs = lines(
      "It was a long night at sea.",
      "He found cheap lodging at \u201CThe Spouter-Inn:\u2014Peter Coffin.\u201D It\u2019s  the place he stayed.",
      "Again: it was a long night at sea, they said.",
    );
    // The words around the line are the block's own, with the space that touches the line and white space as one space.
    const blocks = paragraphs[0]!.chapter.blocks;
    expect(findQuote(paragraphs, 2, '"the spouter-inn:--peter coffin."')).toEqual({
      chapterId: "c1",
      blockId: "b2",
      offset: 26,
      quote: "\u201CThe Spouter-Inn:\u2014Peter Coffin.\u201D",
      before: "He found cheap lodging at ",
      after: " It\u2019s the place he stayed.",
      part: partOfChapter(blocks, "b2", 26),
    });
    expect(findQuote(paragraphs, 2, "it's the place he stayed")).toEqual({
      chapterId: "c1",
      blockId: "b2",
      offset: 59,
      quote: "It\u2019s  the place he stayed",
      before: "He found cheap lodging at \u201CThe Spouter-Inn:\u2014Peter Coffin.\u201D ",
      after: ".",
      part: partOfChapter(blocks, "b2", 59),
    });
    // The same words stand in two paragraphs: the one the model named wins, and a wrong number still finds them.
    expect(findQuote(paragraphs, 3, "a long night at sea")?.blockId).toBe("b3");
    expect(findQuote(paragraphs, 2, "a long night at sea")?.blockId).toBe("b1");
    expect(findQuote(paragraphs, 99, "a long night at sea")?.blockId).toBe("b1");
  });

  it("should find nothing for words the book does not have, and for too few to mean anything", () => {
    const paragraphs = lines("It was a long night at sea.");
    expect(findQuote(paragraphs, 1, "it was a short night at sea")).toBeNull();
    expect(findQuote(paragraphs, 1, "night")).toBeNull();
    expect(findQuote(paragraphs, 1, "  ")).toBeNull();
  });

  it("should cut a line longer than a source may be at a word, from the book's own text", () => {
    const text = `Before. ${"many words go by ".repeat(30)}and it ends.`;
    const found = findQuote(lines(text), 1, text.slice(8))!;
    expect(found.offset).toBe(8);
    expect(found.quote.length).toBeLessThanOrEqual(MAX_ASK_SOURCE_CHARS);
    expect(found.quote.length).toBeGreaterThan(MAX_ASK_SOURCE_CHARS - 20);
    expect(text.startsWith(`${found.quote} `, found.offset)).toBe(true);
  });

  it("should give the words around a line from its own block: to the block's edge, or cut at a word, and never inside a letter", () => {
    const around = (text: string, words: string) => {
      const { before, after } = findQuote(lines("Another paragraph.", text, "And one more."), 2, words)!;
      expect(Math.max(before.length, after.length)).toBeLessThanOrEqual(MAX_ASK_AROUND_CHARS);
      return { before, after };
    };
    // The line is the whole block, white space around it or not: nothing of another paragraph is given.
    expect(around("  The line is here.\n", "the line is here.")).toEqual({ before: "", after: "" });
    // Short enough: all of it, with no sign that more follows. A line break and a tab are one space.
    expect(around("It was late,\n\tand the line is here now, at last.", "the line is here now")).toEqual({ before: "It was late, and ", after: ", at last." });
    // Too long: the nearest words, whole, with the sign that the block goes on.
    expect(around(`${"before words go by ".repeat(5)}the line is here${" and after words go on".repeat(5)}.`, "the line is here")).toEqual({
      before: "\u2026before words go by before words go by before words go by ",
      after: " and after words go on and after words go on and after\u2026",
    });
    // A script without spaces is cut where the room ends: between two letters, never inside a pair of code units,
    // and never between a letter and its sign.
    expect(around(`${"\u{20000}".repeat(40)}the line is here${"\u{20001}".repeat(40)}`, "the line is here")).toEqual({
      before: `\u2026${"\u{20000}".repeat(29)}`,
      after: `${"\u{20001}".repeat(29)}\u2026`,
    });
    expect(around(`${"\u0E01\u0E48".repeat(40)}the line is here${"\u0E02\u0E49".repeat(40)}`, "the line is here")).toEqual({
      before: `\u2026${"\u0E01\u0E48".repeat(29)}`,
      after: `${"\u0E02\u0E49".repeat(29)}\u2026`,
    });
  });

  it("should say how far into its chapter a line stands, counting the blocks that are not sent", () => {
    // 80 letters: 10 seen, 10 hidden, the line's own 20, and 40 the reader has not come to.
    const blocks = [para("a1", "Ten chars."), para("a2", "Hidden ten", { hidden: true }), para("a3", "The line is here now"), para("a4", "Not yet read. ".repeat(3).slice(0, 40))];
    const book = bookOf([chapter("f", [para("f1", "Title page.")], "front"), chapter("a", blocks)]);
    const passage = askPassage(book, book.chapters[1]!, { blockId: "a3", quote: "" }, "read")!;
    expect(ids(passage.paragraphs)).toEqual(["a1", "a3"]);
    const source = findQuote(passage.paragraphs, 2, "line is here")!;
    expect(source).toMatchObject({ blockId: "a3", offset: 4, part: 0.3 });
    expect(source.part).toBe(partOfChapter(blocks, "a3", 4));
  });

  it("should give every line the real answers quote as the book has it, at the offset it names", () => {
    let checked = 0;
    for (const answer of MOBY.answers) {
      for (const mark of answer.text.matchAll(/\[\[(\d+): ([^\]]*)\]\]/g)) {
        const source = findQuote(mobyParagraphs, Number(mark[1]), mark[2]!);
        const block = mobyParagraphs.find((p) => p.block.id === source?.blockId)?.block;
        expect(source, mark[2]).not.toBeNull();
        expect(block?.text.startsWith(source!.quote, source!.offset), mark[2]).toBe(true);
        expect(source!.blockId).toBe(mobyParagraphs[Number(mark[1]) - 1]!.block.id);
        expect(source!.quote).toBe(mark[2]);
        checked += 1;
      }
    }
    expect(checked).toBe(13);
  });
});

describe("createAskReader", () => {
  /** The answer as the reader should get it, worked out the plain way: each quoted line numbered in the order it first comes. */
  function numbered(raw: string) {
    const quotes: string[] = [];
    const text = raw.replace(/\[\[\d+: ([^\]]*)\]\]/g, (_, words: string) => {
      if (!quotes.includes(words)) quotes.push(words);
      return `[[${quotes.indexOf(words) + 1}]]`;
    });
    return { text, quotes };
  }

  it("should turn a real answer into its text with numbered marks and the book's lines under it", () => {
    const answer = MOBY.answers.find((a) => a.name === "sel-en")!;
    const { text, sources } = read(mobyParagraphs, [`<answer>${answer.text}</answer>`]);
    expect(text).toBe(
      'He is disappointed because the small boat to Nantucket had already left. [[1]] He cannot get there until the following Monday, although he arrived on a Saturday night. [[2]]\n\nOutside the book: a "packet" is a boat that regularly carries passengers and mail on a fixed route.',
    );
    expect(sources).toMatchObject([
      { n: 1, chapterId: "c11", blockId: "c11-b3", offset: 270, quote: "the little packet for Nantucket had already sailed", before: "\u2026in December. Much was I disappointed upon learning that ", after: ", and that no way of reaching that place would offer, till\u2026" },
      { n: 2, chapterId: "c11", blockId: "c11-b3", offset: 331, quote: "no way of reaching that place would offer, till the following Monday", after: "." },
    ]);
  });

  // A test for each answer: cut at every place, the four are thousands of replies.
  it.each(MOBY.answers)("should send the same text and sources however the reply is cut into pieces: $name", (answer) => {
    const next = ["Who is Queequeg?", "\u0995\u09C7\u09A8 \u09B8\u09C7 \u09B8\u09AE\u09C1\u09A6\u09CD\u09B0\u09C7 \u09AF\u09BE\u09AF\u09BC?"];
    const reply = `<answer>${answer.text}</answer>\n<next>\n${next.join("\n")}\n</next>\n`;
    const whole = read(mobyParagraphs, [reply]);
    expect(whole.text, answer.name).toBe(numbered(answer.text).text);
    expect(whole.sources.map((s) => s.quote), answer.name).toEqual(numbered(answer.text).quotes);
    expect(whole.next, answer.name).toEqual(next);
    expect(whole.answered).toBe(true);
    // Cut at every place: inside a tag, inside "[[", inside the copied words, between "]" and "]", and inside a question.
    for (let at = 1; at < reply.length; at++) {
      const cut = read(mobyParagraphs, [reply.slice(0, at), reply.slice(at)]);
      if (cut.text !== whole.text) expect(cut.text, `${answer.name} cut at ${at}`).toBe(whole.text);
      if (cut.sources.length !== whole.sources.length) expect(cut.sources, `${answer.name} cut at ${at}`).toEqual(whole.sources);
      if (cut.next?.join("\n") !== next.join("\n")) expect(cut.next, `${answer.name} cut at ${at}`).toEqual(next);
    }
    const letters = read(mobyParagraphs, [...reply]);
    expect(letters.text, answer.name).toBe(whole.text);
    expect(letters.sources, answer.name).toEqual(whole.sources);
    expect(letters.next, answer.name).toEqual(next);
  });

  it("should send the words before a possible mark at once, and the mark only when it is whole", () => {
    const reader = createAskReader(mobyParagraphs);
    expect(reader.push("<answer>The boat had left [[1: the little packet")).toEqual([{ event: "delta", data: { text: "The boat had left" } }]);
    expect(reader.push(" for Nantucket had already sailed]")).toEqual([]);
    expect(reader.push("] and he")).toMatchObject([
      { event: "source", data: { n: 1, chapterId: "c11", blockId: "c11-b3", offset: 270, quote: "the little packet for Nantucket had already sailed" } },
      { event: "delta", data: { text: " [[1]] and he" } },
    ]);
  });

  it("should drop a mark whose words are not in the book, a bare number and an unfinished mark, and leave tidy text", () => {
    const paragraphs = lines("The little packet for Nantucket had already sailed.");
    const text = (reply: string) => {
      const got = read(paragraphs, [`<answer>${reply}`]);
      expect(got.sources).toEqual([]);
      return got.text;
    };
    // A made-up line never reaches the reader, and neither does a paragraph number.
    expect(text("It sailed [[1: on a ship that the book never had]]. He waited [[1]] , then left. [[1: also nowhere in the book]] So it goes.")).toBe("It sailed. He waited, then left. So it goes.");
    expect(text("He saw it [1] and left.")).toBe("He saw it and left.");
    // One bracket where two were asked for is still a mark, and its words are still checked.
    expect(read(paragraphs, ["<answer>It sailed [1: the little packet for] early."])).toMatchObject({ text: "It sailed [[1]] early.", sources: [{ n: 1, offset: 0, quote: "The little packet for" }] });
    expect(text("ছোট জাহাজটি আগেই ছেড়ে গিয়েছিল [[1: the big ship that never was]]। পরের সোমবার।")).toBe("ছোট জাহাজটি আগেই ছেড়ে গিয়েছিল। পরের সোমবার।");
    expect(text("- One reason [[1: nowhere in the book at all]]\n- Another [[1: nor is this one there]]")).toBe("- One reason\n- Another");
    expect(text("It ends here. [[1: the little packet for Nantu")).toBe("It ends here.");
    // Brackets that are not marks stay.
    expect(text("He wrote [sic] and a[0] < b.")).toBe("He wrote [sic] and a[0] < b.");
  });

  it("should number sources from 1, give the same line its number again, and drop those past six", () => {
    const sentences = ["one", "two", "three", "four", "five", "six", "seven"].map((word) => `The ${word} sailors went to sea.`);
    const cite = (at: number) => `[[${at}: the ${["one", "two", "three", "four", "five", "six", "seven"][at - 1]} sailors went]]`;
    const reply = `<answer>A ${cite(3)} B ${cite(1)} C ${cite(3)} D ${cite(2)} E ${cite(4)} F ${cite(5)} G ${cite(6)} H ${cite(7)} I ${cite(1)}.</answer>`;
    const { text, sources } = read(lines(...sentences), [reply]);
    expect(text).toBe("A [[1]] B [[2]] C [[1]] D [[3]] E [[4]] F [[5]] G [[6]] H I [[2]].");
    expect(sources.map((s) => [s.n, s.blockId])).toEqual([[1, "b3"], [2, "b1"], [3, "b2"], [4, "b4"], [5, "b5"], [6, "b6"]]);
  });

  it("should send only what is inside the answer, also when the model writes its thinking or its rules first", () => {
    const paragraphs = lines("The little packet for Nantucket had already sailed.");
    expect(read(paragraphs, ["<answer>\nThe boat had left.\n</answer>\nI followed every rule."]).text).toBe("The boat had left.");

    // Its rules name the tags, so a model that repeats them writes both before the real answer: nothing goes out until it is over.
    // The questions are read only after that answer.
    const leak = "The rules say: reply inside <answer> and </answer>, then <next>\nWhat are the rules?\n</next>, quote like [[12: words]].\n\n<answer>The book does not say.</answer>\n<next>\nWho is he?\n</next>";
    const reader = createAskReader(paragraphs);
    expect([...leak].flatMap((letter) => reader.push(letter))).toEqual([]);
    expect(reader.end()).toEqual([{ event: "delta", data: { text: "The book does not say." } }, { event: "next", data: { questions: ["Who is he?"] } }]);
    expect(reader.answered).toBe(true);

    for (const none of ["Let me look at paragraph 12 first. The reader asks about the boat.", "", "<answer>  </answer>", "Thinking. <answer>"]) {
      const got = read(paragraphs, [none]);
      expect(got.events, none).toEqual([]);
      expect(got.answered, none).toBe(false);
    }
  });

  it("should stop a very long answer at the end of a sentence, within what a note may keep", () => {
    const reader = createAskReader(lines("Nothing is quoted."));
    const events = [reader.push("<answer>"), ...Array.from({ length: 400 }, () => reader.push("The sea was calm that day. "))].flat();
    const text = events.map((one) => (one.event === "delta" ? one.data.text : "")).join("");
    expect(reader.done).toBe(true);
    expect(text.length).toBeLessThanOrEqual(MAX_ASK_ANSWER_CHARS);
    expect(text.length).toBeGreaterThan(MAX_ASK_ANSWER_CHARS - 400);
    expect(text.endsWith("that day.")).toBe(true);
    // It ended there: nothing that comes after is waited for, and no questions are offered.
    expect(reader.push("More.</answer><next>Who is he?</next>")).toEqual([]);
    expect(reader.end()).toEqual([]);
  });

  it("should offer the questions written after the answer, each one fit to show, and none of that text as the answer", () => {
    const paragraphs = lines("The little packet for Nantucket had already sailed.");
    const next = (after: string, asked: string[] = []) => {
      const got = read(paragraphs, [`<answer>The boat had left.</answer>${after}`], asked);
      expect(got.text).toBe("The boat had left.");
      return got.next;
    };
    // List signs, numbers and quotation marks around a question go. Other words after the answer are never sent.
    expect(next('\nI kept to my rules.\n<next>\n- Who is Queequeg?\n2. \u201CWhy Nantucket?\u201D\n</next>\nThat is all.')).toEqual(["Who is Queequeg?", "Why Nantucket?"]);
    // An empty line, one too long, one with a mark and one with a tag are dropped.
    expect(next(`<next>\n\n${"long ".repeat(MAX_ASK_NEXT_CHARS / 5)}?\nSee [[1: the little packet]] there?\nIs <b>this</b> it?\n${"a".repeat(MAX_ASK_NEXT_CHARS)}\n</next>`)).toEqual(["a".repeat(MAX_ASK_NEXT_CHARS)]);
    // So is a question of the thread, and one offered twice, however it is written.
    expect(next("<next>Why did he go?\nwho is  QUEEQUEG\nWhat then?\n\"what then\"</next>", ["Who is Queequeg?", "Why did he go"])).toEqual(["What then?"]);
    expect(next("<next>One is it?\nTwo is it?\nThree is it?</next>")).toEqual(["One is it?", "Two is it?"]);
    // The reply ended inside them: a line that may be half a question is not offered.
    expect(next("<next>\nWho is he?\nWhat is th")).toEqual(["Who is he?"]);
    // The closing tag left out, or written after the questions: the answer still ends where they begin, however the reply is cut.
    for (const reply of ["<answer>The boat had left.\n<next>\nWho is he?\n</next>", "<answer>The boat had left.\n<next>\nWho is he?\n</next>\n</answer>", "A note.\n<answer>The boat had left.\n<next>\nWho is he?\n</next>"]) {
      for (const pieces of [[reply], [...reply]]) expect(read(paragraphs, pieces), reply).toMatchObject({ text: "The boat had left.", next: ["Who is he?"] });
    }
    // No question left: nothing is said about them.
    for (const none of ["", "\nThat is all.", "<next>\n\n</next>", "<next>Why did he go?</next>", "<next>What is th"]) expect(next(none, ["Why did he go?"]), none).toBeUndefined();
    // No answer: no questions either.
    expect(read(paragraphs, ["<answer> </answer><next>Who is he?</next>"]).events).toEqual([]);
  });

  it("should not keep the reader waiting for questions that do not come", () => {
    const paragraphs = lines("The little packet for Nantucket had already sailed.");
    const begun = (after: string) => {
      const reader = createAskReader(paragraphs);
      expect(reader.push("<answer>Yes.</answer>")).toEqual([{ event: "delta", data: { text: "Yes." } }]);
      expect(reader.done).toBe(false);
      const events = reader.push(after);
      return { events, done: reader.done, reader };
    };
    // Something else is written after the answer: 200 characters of it and the reader is let go.
    expect(begun("x".repeat(199))).toMatchObject({ events: [], done: false });
    expect(begun("x".repeat(200))).toMatchObject({ events: [], done: true });
    // The questions never close: 400 characters of them and the reader is let go, with none offered.
    expect(begun(`<next>${"Who is he?\n".repeat(36)}abc`)).toMatchObject({ events: [], done: false });
    const open = begun(`<next>${"Who is he?\n".repeat(36)}abcd`);
    expect(open).toMatchObject({ events: [], done: true });
    expect(open.reader.push("</next>")).toEqual([]);
    // They are done as soon as they close.
    expect(begun("\n<next>Who is he?</next>")).toMatchObject({ events: [{ event: "next", data: { questions: ["Who is he?"] } }], done: true });
    // It is where the tags stand in the reply that counts, not how the reply was cut into pieces.
    for (const [junk, close, offered] of [[199, 399, true], [200, 399, false], [199, 400, false]] as const) {
      const reply = `<answer>Yes.</answer>${"x".repeat(junk)}<next>${"Who is he?\n".padEnd(close, " ")}</next>`;
      for (const pieces of [[reply], [...reply]]) expect(read(paragraphs, pieces).next, `${junk} ${close} ${pieces.length}`).toEqual(offered ? ["Who is he?"] : undefined);
    }
  });
});

describe("answerQuestion", () => {
  function helper(reply: (request: LlmRequest) => string[]) {
    const seen: LlmRequest[] = [];
    const llm: Llm = {
      model: () => "fake",
      async *streamText(request) {
        seen.push(request);
        yield* reply(request);
      },
    };
    return { llm, seen };
  }
  const question = (chapterAt: number, blockId: string, ask = "Where did they come from?"): AskQuestion => ({
    book: long,
    chapter: long.chapters[chapterAt]!,
    passage: askPassage(long, long.chapters[chapterAt]!, { blockId, quote: "" }, "read")!,
    quote: "",
    question: ask,
    scope: "read",
    history: [],
    language: "Bangla",
  });
  const answer = (request: LlmRequest) => (request.task === "search" ? ["Kokovoko, island"] : ["<answer>It is ", "said.</answer>"]);
  const run = async (ask: AskQuestion, helpers: { first: Llm; later: Llm }, signal = new AbortController().signal) => {
    const events: AskEvent[] = [];
    for await (const one of answerQuestion(ask, helpers, signal)) events.push(one);
    return events;
  };

  it("should count a question once: its first call on the reader's day, and the answer after the search words not again", async () => {
    // Too long to send whole: the search words are asked for first, and the paragraph they find is in the answer's prompt.
    const first = helper(answer);
    const later = helper(answer);
    expect(await run(question(5, "c6-p40", "কোথা থেকে এসেছে?"), { first: first.llm, later: later.llm })).toEqual([{ event: "delta", data: { text: "It is" } }, { event: "delta", data: { text: " said." } }]);
    expect(first.seen.map((r) => r.task)).toEqual(["search"]);
    expect(later.seen.map((r) => r.task)).toEqual(["ask"]);
    expect(later.seen[0]!.user).toContain("c1-p10 They came from Kokovoko");

    // Short enough to send whole: one call, and it is the counted one.
    const only = helper(answer);
    const unused = helper(answer);
    await run(question(1, "c2-p80"), { first: only.llm, later: unused.llm });
    expect(only.seen.map((r) => r.task)).toEqual(["ask"]);
    expect(unused.seen).toEqual([]);
  });

  it("should end with the reason, and no answer that is not counted, when the reader's day is used up or they have no helper", async () => {
    for (const kind of ["limit", "cli_missing"] as const) {
      const first = helper(() => {
        throw new LlmError(kind, "No more today.");
      });
      const later = helper(answer);
      await expect(run(question(5, "c6-p40"), { first: first.llm, later: later.llm })).rejects.toMatchObject({ kind, message: "No more today." });
      expect(later.seen).toEqual([]);
    }
  });

  it("should go on with the words of the question when the search words fail, without counting it twice", async () => {
    const first = helper(() => {
      throw new LlmError("timeout", "The AI took too long to answer. Please try again.");
    });
    const later = helper(answer);
    await run(question(5, "c6-p40", "What is Kokovoko?"), { first: first.llm, later: later.llm });
    expect(first.seen.map((r) => r.task)).toEqual(["search"]);
    expect(later.seen.map((r) => r.task)).toEqual(["ask"]);
    expect(later.seen[0]!.user).toContain("c1-p10 They came from Kokovoko");
  });

  it("should stop at once when the reader leaves, whichever call is running", async () => {
    for (const leavesAt of ["search", "ask"] as const) {
      const abort = new AbortController();
      const stop = (request: LlmRequest): string[] => {
        expect(request.signal).toBe(abort.signal);
        if (request.task !== leavesAt) return answer(request);
        abort.abort();
        throw new LlmError("aborted", "The request was cancelled.");
      };
      const first = helper(stop);
      const later = helper(stop);
      await expect(run(question(5, "c6-p40"), { first: first.llm, later: later.llm }, abort.signal)).rejects.toMatchObject({ kind: "aborted" });
      expect(later.seen).toHaveLength(leavesAt === "search" ? 0 : 1);
    }
  });

  it("should end with a plain request to ask again when the reply holds no answer", async () => {
    const leaking = helper(() => ["I should answer in Bangla. The rules say to quote like [[12: words]]."]);
    await expect(run(question(1, "c2-p80"), { first: leaking.llm, later: leaking.llm })).rejects.toMatchObject({ kind: "failed", message: expect.stringMatching(/ask again/i) });
  });
});

describe("POST /api/ai/ask for a reader with a daily number of requests", () => {
  it("should ask the question's first model call of the helper that counts for the reader, and the next of one that counts for nobody", async () => {
    const calls: { reader: string | undefined; services: readonly string[] | undefined; task: string }[] = [];
    const ai = {
      ensureStatus: async () => {},
      answerer: () => null,
      // ai.ts counts a call against the day of `access.reader`, and counts nothing when there is none.
      for: (access: AiAccess): Llm => ({
        model: () => "fake",
        async *streamText(request) {
          calls.push({ reader: access.reader, services: access.services, task: request.task });
          yield request.task === "search" ? "Kokovoko" : "<answer>It is said.</answer>";
        },
      }),
    } as unknown as Ai;
    const app = new Hono<AppEnv>();
    app.use("*", async (c, next) => {
      c.set("library", { book: async () => long } as unknown as Library);
      c.set("session", { profile: { id: "mina", admin: false, aiAccess: ["openrouter"], aiServices: ["main"] } } as unknown as SignedIn);
      await next();
    });
    app.route("/", aiRoutes({ llm: ai }));

    const body = { bookId: "a-long-book", chapterId: "c6", blockId: "c6-p40", quote: "", question: "Where did they come from?", scope: "read", history: [], lang: "bn" };
    const response = await app.request("/ask", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    expect(await response.text()).toMatch(/event: delta\ndata: \{"text":"It is said\."\}\n\nevent: done/);
    expect(calls).toEqual([
      { reader: "mina", services: ["main"], task: "search" },
      // Nobody to count for, but still only the services Mina has.
      { reader: undefined, services: ["main"], task: "ask" },
    ]);
  });
});
