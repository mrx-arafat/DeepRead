// The drawn covers of the free classics (classic-art/<number>.svg, made for DeepRead) and the colours that go with each.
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

const PLAIN: ClassicArt = { paper: "#1e2228", ink: "#f3ead8", title: "top" };

/** A classic's cover drawing and colours; a book nobody has drawn a cover for gets a plain dark one. */
export function classicArt(id: string): ClassicArt & { picture: string | undefined } {
  return { ...(ART[id] ?? PLAIN), picture: pictures[`./classic-art/${id}.svg`] };
}
