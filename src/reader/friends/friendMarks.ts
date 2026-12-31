import { useEffect, useState } from "react";
import type { Chapter, Friend, FriendMark } from "../../../shared/types.ts";
import { readableBlocks } from "../book.ts";
import { createRangeCache, paintMark } from "../markRanges.ts";
import { subscribeMounts } from "../mountRegistry.ts";
import { quoteSpans } from "../textRanges.ts";
import "./friends.css";

/**
 * The marks of `friends` whose words stand in `chapters` where the mark says. A page opened long ago, or kept for
 * reading offline, can hold another reading of the book than DeepRead has now: there a mark is left out, never guessed.
 */
export function marksThatFit(friends: readonly Friend[], chapters: readonly Chapter[]): FriendMark[] {
  const marks = friends.flatMap((friend) => friend.marks);
  if (!marks.length) return [];
  const texts = new Map(chapters.flatMap((chapter) => readableBlocks(chapter).map((block) => [`${chapter.id} ${block.id}`, block.text] as const)));
  return marks.filter((mark) => mark.text !== "" && texts.get(`${mark.chapterId} ${mark.blockId}`)?.slice(mark.start, mark.end) === mark.text);
}

/** The names of the friends who marked any of the words of a passage, as the friends are listed. */
export function whoMarked(friends: readonly Friend[], chapters: readonly Chapter[], passage: { chapterId: string; blockId: string; quote: string; offset: number } | null): string[] {
  const chapter = passage && chapters.find((each) => each.id === passage.chapterId);
  if (!passage || !chapter || !friends.some((friend) => friend.marks.length > 0)) return [];
  const spans = quoteSpans(readableBlocks(chapter), passage.blockId, passage.quote, passage.offset);
  return friends
    .filter((friend) => marksThatFit([friend], [chapter]).some((mark) => spans.some(({ blockId, span }) => blockId === mark.blockId && span.start < mark.end && mark.start < span.end)))
    .map((friend) => friend.profile.name);
}

/** Draws a line of dashes under what friends highlighted, painted again as chunks of text come and go (mountRegistry.ts). */
export function useFriendMarks(friends: readonly Friend[], chapters: readonly Chapter[]): void {
  const [cache] = useState(createRangeCache);
  useEffect(() => {
    const marks = marksThatFit(friends, chapters);
    if (!marks.length) return;
    const paint = () => {
      paintMark("dr-friend", marks.flatMap((mark) => cache.rangeIn(mark.blockId, mark) ?? []));
      cache.sweep();
    };
    paint();
    const unsubscribe = subscribeMounts(paint);
    return () => {
      unsubscribe();
      paintMark("dr-friend", null);
    };
  }, [friends, chapters, cache]);
}
