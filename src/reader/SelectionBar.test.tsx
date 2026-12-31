import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { SelectionBar } from "./SelectionBar.tsx";

// Whose AI the reader is using is the session's to say; the bar's choices are what is looked at here.
vi.mock("./aiStatusStore.ts", () => ({ useHelperCredit: () => null }));

const noop = () => {};
const range = { getBoundingClientRect: () => new DOMRect(), getClientRects: () => [], startContainer: null } as unknown as Range;
const highlight = { color: "yellow", editing: false, onPick: noop, onRemove: noop } as const;
const bar = (compact: boolean, onAsk?: () => void) =>
  renderToStaticMarkup(<SelectionBar range={range} compact={compact} lang="bn" onExplain={noop} onAsk={onAsk} onListen={noop} onCopyLink={noop} onShare={noop} />);
const words = (html: string) => html.replace(/<svg.*?<\/svg>/g, "").split(/<[^>]+>/).map((word) => word.trim()).filter(Boolean);

it("should offer Ask beside Explain, in a phone's first row too, and only for words that can be placed in the book", () => {
  // Wide screens: right after Explain, before the other questions.
  expect(words(bar(false, noop)).slice(0, 3)).toEqual(["Explain", "Ask", "In Bangla"]);
  // Phones: in the first row, before More, and no longer in the list under More.
  const phone = bar(true, noop);
  expect(phone).toMatch(/data-choices="3"[^]*Explain<\/button><button type="button"><svg[^]*?<\/svg> Ask<\/button><button[^>]*aria-expanded="false"[^>]*>More/);
  expect(phone.slice(phone.indexOf("selection-extra"))).not.toMatch(/> ?Ask<\/button>/);
  expect(bar(false)).not.toMatch(/> ?Ask<\/button>/);
  expect(bar(true)).toContain('data-choices="2"');
});

it("should keep a wide screen's row to what is used most, with every other choice in the folded menu under More", () => {
  const html = renderToStaticMarkup(
    <SelectionBar range={range} compact={false} lang="bn" onExplain={noop} onAsk={noop} onListen={noop} onReflect={noop} onConnect={noop} onBookmark={noop} onCopyLink={noop} onShare={noop} highlight={highlight} />,
  );
  const [row = "", menu = ""] = html.split(/<div[^>]*selection-menu[^>]*hidden=""[^>]*>/);
  expect(words(row)).toEqual(["Explain", "Ask", "In Bangla", "More"]);
  expect(row.match(/data-color="\w+"/g)).toHaveLength(4);
  expect(words(menu)).toEqual(["Deep dive", "Example", "Write a note", "Connect", "Bookmark", "Copy link", "Share"]);
});
