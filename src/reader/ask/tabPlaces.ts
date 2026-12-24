// Where the numbered tabs stand over the page edge.

/**
 * Where each tab stands, in px from the left of an edge `width` wide: as near the place it marks (`wanted`) as it can
 * be while two tabs are at least `room` apart, middle to middle, and every tab is wholly inside. Tabs that would
 * overlap move apart by the same amount to both sides. An edge too narrow for them all is shared evenly.
 */
export function tabPlaces(wanted: readonly number[], width: number, room: number): number[] {
  const count = wanted.length;
  const step = Math.min(room, width / count);
  const order = wanted.map((_, at) => at).sort((a, b) => wanted[a]! - wanted[b]!);
  // From the left: a tab joins the group before it when it would stand too near, and a group stands round the middle
  // of what its tabs want. `sum` adds up where each would put the group's first tab.
  const groups: { sum: number; size: number }[] = [];
  order.forEach((at, rank) => {
    let group = { sum: wanted[at]! - rank * step, size: 1 };
    for (let before = groups[groups.length - 1]; before && before.sum / before.size > group.sum / group.size; before = groups[groups.length - 1]) {
      groups.pop();
      group = { sum: before.sum + group.sum, size: before.size + group.size };
    }
    groups.push(group);
  });
  const places: number[] = [];
  let rank = 0;
  for (const group of groups) {
    for (let within = 0; within < group.size; within++, rank++) {
      // Room for the tabs before it on the left, and for those after it on the right.
      const least = step / 2 + rank * step;
      const most = width - step / 2 - (count - 1 - rank) * step;
      places[order[rank]!] = Math.min(most, Math.max(least, group.sum / group.size + rank * step));
    }
  }
  return places;
}
