// The drawn covers of the featured classics (classic-art/<number>.svg, made for DeepRead) and the colours that go with each.
// Kept as files, not inlined: the window that shows them opens on demand.
const pictures = import.meta.glob<string>("./classic-art/*.svg", { eager: true, query: "?url&no-inline", import: "default" });

interface ClassicArt {
  /** The cover's own colour, which also fills the window while the book is in the spotlight. */
  paper: string;
  /** Text on `paper`: at least 7:1 for every book here. */
  ink: string;
  /** Where the drawing leaves room for the title; `plate` is a label over a pattern. */
  title: "top" | "bottom" | "plate";
}

const ART: Record<string, ClassicArt> = {
  72890: { paper: "#17283a", ink: "#f4e9d6", title: "top" },
  40745: { paper: "#241a38", ink: "#f3e9dc", title: "top" },
  13415: { paper: "#d7dccb", ink: "#17343b", title: "top" },
  1952: { paper: "#e2ad2b", ink: "#3a2503", title: "plate" },
  375: { paper: "#2f3f3a", ink: "#f0eadb", title: "top" },
  11438: { paper: "#0f2f2b", ink: "#eef0dc", title: "top" },
  31377: { paper: "#3b0f1d", ink: "#f6e6d4", title: "bottom" },
  13871: { paper: "#ecdfc6", ink: "#3d2914", title: "top" },
  77576: { paper: "#6a2a20", ink: "#fbeedb", title: "top" },
  77935: { paper: "#0e1838", ink: "#f2ead6", title: "bottom" },
  1911: { paper: "#1e2228", ink: "#f3ead8", title: "bottom" },
  41085: { paper: "#f1d8cf", ink: "#5c1024", title: "top" },
  30526: { paper: "#2a2722", ink: "#f3e8d0", title: "bottom" },
  45315: { paper: "#f0dfba", ink: "#3b130a", title: "top" },
};

const PAIRS = Object.values(ART);

const steps = (count: number, line: (i: number) => string): string => Array.from({ length: count }, (_, i) => line(i)).join("");
/** Line drawings for the books nobody has drawn a cover for, on the same 200 by 300 sheet, below where the title goes. */
const MOTIFS = [
  // A sun going down behind the sea.
  steps(7, (i) => `M0 ${222 + i * 13}q25-9 50 0t50 0t50 0t50 0`) + "M62 214a38 38 0 0 1 76 0",
  // Arches, one inside another.
  steps(7, (i) => `M${16 + i * 12} 300v-78a${84 - i * 12} ${84 - i * 12} 0 0 1 ${168 - i * 24} 0v78`),
  // Rays from the foot of the cover.
  steps(13, (i) => `M100 306L${(100 + 190 * Math.cos((Math.PI * i) / 12)).toFixed(1)} ${(306 - 176 * Math.sin((Math.PI * i) / 12)).toFixed(1)}`) + "M70 300a30 30 0 0 1 60 0",
  // A lattice of diamonds.
  steps(4, (row) => steps(5, (i) => `M${i * 50 - (row % 2) * 25} ${156 + row * 36}l25 36l-25 36l-25-36z`)),
  // Hills behind hills.
  steps(6, (i) => `M0 ${196 + i * 19}q${36 + i * 9}-${44 - i * 5} 100-6t100-${10 - i * 3}`) + "M150 158a14 14 0 1 0 .1 0",
];

type Art = ClassicArt & { picture: string | undefined };

/** Every pairing of colours and drawing there is, each made the first time a book wears it. */
const drawn = new Map<number, Art>();

/** A cover for a book of the whole catalogue: the letters of its key pick the colours and the drawing, so it always looks the same. */
function drawnFor(key: string): Art {
  // FNV-1a, its high bits, which are the well mixed ones.
  let hash = 0x811c9dc5;
  for (let at = 0; at < key.length; at++) hash = Math.imul(hash ^ key.charCodeAt(at), 0x01000193) >>> 0;
  const which = Math.floor((hash / 0x100000000) * PAIRS.length * MOTIFS.length);
  let art = drawn.get(which);
  if (!art) {
    const { paper, ink } = PAIRS[which % PAIRS.length]!;
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 300"><rect width="200" height="300" fill="${paper}"/><path d="${MOTIFS[Math.floor(which / PAIRS.length)]}" fill="none" stroke="${ink}" stroke-opacity=".42" stroke-width="2.4"/></svg>`;
    art = { paper, ink, title: "top", picture: `data:image/svg+xml,${encodeURIComponent(svg)}` };
    drawn.set(which, art);
  }
  return art;
}

/** A book's cover drawing and colours: its own for a featured classic, one made from its key ("archive:emma00aust") for any other. */
export function classicArt(key: string): Art {
  const id = key.startsWith("gutenberg:") ? key.slice("gutenberg:".length) : key;
  const art = ART[id];
  return art ? { ...art, picture: pictures[`./classic-art/${id}.svg`] } : drawnFor(id);
}
