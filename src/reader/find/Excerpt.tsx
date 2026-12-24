import type { FoundPlace } from "../../../shared/search.ts";

/** The words around a found place, with the found ones marked. */
export function Excerpt({ place }: { place: FoundPlace }) {
  const end = place.matchStart + place.length;
  return (
    <span className="find-excerpt" dir="auto">
      {place.excerpt.slice(0, place.matchStart)}
      <mark>{place.excerpt.slice(place.matchStart, end)}</mark>
      {place.excerpt.slice(end)}
    </span>
  );
}
