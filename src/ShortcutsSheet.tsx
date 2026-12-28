import { X } from "lucide-react";
import { useEffect, useRef, useState, type MouseEvent } from "react";
import { overlayOpen } from "./overlayOpen.ts";

const OPEN = "deepread:shortcuts";

/** For a button that offers the list of keys. */
export const openShortcuts = (): void => void window.dispatchEvent(new Event(OPEN));

type Row = [keys: string[], does: string];

// Every key DeepRead answers to. A new one belongs here and in the README's "By keyboard".
const GROUPS: [string, Row[]][] = [
  ["Everywhere", [
    [["?"], "Show this list"],
    [["Tab", "Shift + Tab"], "Move between controls, and into the book text"],
    [["Esc"], "Close what is open"],
  ]],
  ["Library", [
    [["/", "Ctrl + K", "⌘ + K"], "Find a book"],
    [["Esc"], "Clear the book search"],
  ]],
  ["Find in a book", [
    [["/", "Ctrl + F", "⌘ + F"], "Open the search"],
    [["Enter", "Shift + Enter"], "Go to the next or the previous place"],
    [["F3", "Ctrl + G", "⌘ + G"], "Next place, also from the book text; with Shift, the previous one"],
    [["Esc"], "Back to my page, then close the search"],
  ]],
  ["In the book text", [
    [["↑", "↓"], "Move between paragraphs"],
    [["←", "→"], "Move word by word"],
    [["Shift + ←", "Shift + →"], "Select a passage word by word"],
    [["Enter", "Menu"], "Look up the word, or open the bar for the selection"],
    [["←", "→"], "In that bar, move between its buttons"],
    [["Esc"], "Close the word card or the bar; with nothing open, stop listening"],
    [["T"], "With translation on, turn the page into the other language; hold it to glance at the English"],
  ]],
  ["Pages layout", [
    [["→", "↓", "Page Down", "Space"], "Next page"],
    [["←", "↑", "Page Up", "Shift + Space"], "Previous page"],
  ]],
  ["Speed reading", [
    [["Space"], "Pause the mark, or go on"],
    [["←", "→"], "Back or on by one sentence"],
    [["↑", "↓"], "Faster or slower"],
    [["Enter"], "In Skim, bring back the paragraph the word cursor is in"],
    [["Esc"], "Leave, then close the result"],
  ]],
];

/** The list of keys, opened by `?` from any page of the shelf. */
export function ShortcutsSheet() {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const show = () => setOpen(true);
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "?" || event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey || overlayOpen()) return;
      if (event.target instanceof Element && event.target.closest("input, textarea, select, [contenteditable]")) return;
      event.preventDefault();
      setOpen(true);
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener(OPEN, show);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener(OPEN, show);
    };
  }, []);

  return open ? <Sheet onClose={() => setOpen(false)} /> : null;
}

function Sheet({ onClose }: { onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const before = document.activeElement;
    const box = dialog.current;
    box?.showModal();
    return () => {
      if (box?.open) box.close();
      if (before instanceof HTMLElement && before.isConnected) before.focus({ preventScroll: true });
    };
  }, []);

  function closeOnBackdrop(event: MouseEvent<HTMLDialogElement>) {
    const box = event.currentTarget.getBoundingClientRect();
    const outside = event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom;
    if (event.target === event.currentTarget && outside) dialog.current?.close();
  }

  return (
    <dialog ref={dialog} className="shortcuts" aria-labelledby="shortcuts-title" onClose={onClose} onClick={closeOnBackdrop}>
      <header className="shortcuts__head">
        <h2 id="shortcuts-title">Keyboard shortcuts</h2>
        <button type="button" className="icon-button" aria-label="Close shortcuts" onClick={() => dialog.current?.close()}><X size={20} aria-hidden /></button>
      </header>
      {GROUPS.map(([title, rows]) => (
        <section key={title}>
          <h3>{title}</h3>
          <dl>
            {rows.map(([keys, does]) => (
              <div key={does}>
                <dt>{keys.map((key) => <kbd key={key}>{key}</kbd>)}</dt>
                <dd>{does}</dd>
              </div>
            ))}
          </dl>
        </section>
      ))}
    </dialog>
  );
}
