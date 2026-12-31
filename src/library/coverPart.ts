// The sizes on a made cover are shares of its width, in hundredths: `--part`. The stylesheet says that in `cqw`, which
// Safari knows from iOS 16. Before that the width is measured here, again whenever the cover changes size.

let sizes: ResizeObserver | undefined;

/** A `ref` for a cover: keeps `--part` right where the stylesheet cannot, and does nothing anywhere else. */
export function coverPart(cover: HTMLElement | null): (() => void) | undefined {
  if (!cover || CSS.supports("width", "1cqw")) return undefined;
  sizes ??= new ResizeObserver((changed) => {
    for (const { target, contentRect } of changed) (target as HTMLElement).style.setProperty("--part", `${contentRect.width / 100}px`);
  });
  sizes.observe(cover);
  return () => sizes?.unobserve(cover);
}
