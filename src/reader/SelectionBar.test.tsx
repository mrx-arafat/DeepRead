import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { SelectionBar } from "./SelectionBar.tsx";

// Whose AI the reader is using is the session's to say; the bar's choices are what is looked at here.
vi.mock("./aiStatusStore.ts", () => ({ useHelperCredit: () => null }));

const noop = () => {};
const range = { getBoundingClientRect: () => new DOMRect(), getClientRects: () => [], startContainer: null } as unknown as Range;
const bar = (compact: boolean, onAsk?: () => void) =>
  renderToStaticMarkup(<SelectionBar range={range} compact={compact} lang="bn" onExplain={noop} onAsk={onAsk} onListen={noop} onCopyLink={noop} onShare={noop} />);

it("should offer Ask beside Explain, in a phone's first row too, and only for words that can be placed in the book", () => {
  // Wide screens: right after Explain, before the other questions.
  expect(bar(false, noop)).toMatch(/Explain<\/button><button type="button"> ?Ask<\/button><div[^>]*class="selection-extra"><button type="button"> ?Deep dive/);
  // Phones: in the first row, before More, and no longer in the list under More.
  const phone = bar(true, noop);
  expect(phone).toMatch(/data-choices="3"[^]*Explain<\/button><button type="button"><svg[^]*?<\/svg> Ask<\/button><button[^>]*aria-expanded="false"[^>]*>More/);
  expect(phone.slice(phone.indexOf("selection-extra"))).not.toMatch(/> ?Ask<\/button>/);
  expect(bar(false)).not.toMatch(/> ?Ask<\/button>/);
  expect(bar(true)).toContain('data-choices="2"');
});
