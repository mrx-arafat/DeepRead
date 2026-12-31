import { BookOpenText, Download, Search, Undo2, X } from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState, type FormEvent, type MouseEvent } from "react";
import { MAX_REFLECTION_CHARS, type BookDetail, type Note, type ReflectionNote } from "../../shared/types.ts";
import { chapterName } from "./book.ts";
import { exportNotebookMarkdown, notebookFileName, saveNotebook } from "./notebookExport.ts";
import { entryKind, entryLabel, entryNoun, entryPreview, entryText, groupByChapter, keptEntries, type EntryKind } from "./notebookEntries.ts";
import { FriendsRow } from "./friends/FriendsRow.tsx";
import type { Friends } from "./friends/useFriends.ts";
import { EntryTag, NotebookNote } from "./NotebookNote.tsx";
import { PASSAGE_GONE, type Passage } from "./notebookSource.ts";
import { NoteSyncStatus } from "./NoteSyncStatus.tsx";
import type { NoteSyncState } from "./noteSync.ts";
import { readConnections } from "../connections/connectionsStore.ts";
import type { NotebookConnections } from "../connections/useReaderConnections.tsx";
import { currentReader } from "../library/shelfCache.ts";
import { readWords } from "../words/wordsStore.ts";

export type NotebookDraft = { chapterId: string; blockId: string; quote: string; offset: number };

type Props = {
  book: BookDetail;
  entries: Note[];
  initialDraft: NotebookDraft | null;
  removed: Note | null;
  syncState: NoteSyncState;
  connections: NotebookConnections;
  /** The people this book is shared with, who may see the highlights in it. */
  friends?: Friends;
  actions: {
    saveReflection: (draft: NotebookDraft, text: string, id?: string) => void;
    remove: (id: string) => void;
    restore: () => void;
    /** Takes the reader to an entry's passage, or to a line of the book under a saved answer. False when it is gone. */
    openSource: (passage: Passage) => Promise<boolean>;
    retry: () => void;
    discard: () => void;
  };
  onClose: () => void;
};

const KINDS: { value: EntryKind | "all"; label: string }[] = [
  { value: "all", label: "All" },
  { value: "highlight", label: "Highlights" },
  { value: "answer", label: "Answers" },
  { value: "reflection", label: "Reflections" },
  { value: "bookmark", label: "Bookmarks" },
];

/** Wide enough for the list and the open note side by side (the same width as in styles.css). */
const SIDE_BY_SIDE = "(min-width: 52rem)";

/** A new reflection, once saved, is opened when it shows up in the list: saving does not say which id it got. */
type JustSaved = NotebookDraft & { text: string };

/**
 * Entries removed while the Notebook is open, which keep their rows so that no row moves under the pointer, and the
 * order every entry stood in when the last one went: two entries on one passage have no other order to go back to.
 */
type Gone = { notes: Note[]; order: string[] };
const NONE_GONE: Gone = { notes: [], order: [] };

/** The reader's private, per-book collection of passages and words: a list by chapter, and one entry open in full. */
export function Notebook({ book, entries, initialDraft, removed, syncState, connections, friends, actions, onClose }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const editor = useRef<HTMLTextAreaElement>(null);
  const listPane = useRef<HTMLElement>(null);
  const notePane = useRef<HTMLElement>(null);
  const groupId = useId();
  const [chapterId, setChapterId] = useState("");
  const [query, setQuery] = useState("");
  const [kind, setKind] = useState<EntryKind | "all">("all");
  const [selected, setSelected] = useState<Set<string> | null>(null);
  // Checkboxes only while choosing what to export: the rest of the time the list is for reading.
  const [choosing, setChoosing] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const [focusNote, setFocusNote] = useState(false);
  const [draft, setDraft] = useState<NotebookDraft | null>(initialDraft);
  const [editId, setEditId] = useState<string | undefined>();
  const [text, setText] = useState("");
  const [justSaved, setJustSaved] = useState<JustSaved | null>(null);
  const [sourceError, setSourceError] = useState<string | null>(null);
  const [gone, setGone] = useState(NONE_GONE);
  // What was just removed or put back, for a screen reader: the row says it to the eye.
  const [told, setTold] = useState("");

  const kept = useMemo(() => keptEntries(entries, book.chapters), [entries, book.chapters]);
  // The one removed last can be put back, also when it was removed on the page a moment before the Notebook was opened.
  const removedRows = useMemo(() => {
    const here = new Set(entries.map((note) => note.id));
    const earlier = gone.notes.filter((note) => !here.has(note.id) && note.id !== removed?.id);
    return removed && !here.has(removed.id) ? [...earlier, removed] : earlier;
  }, [gone.notes, removed, entries]);
  const goneIds = useMemo(() => new Set(removedRows.map((note) => note.id)), [removedRows]);
  // Every row, in the order the entries had before any was removed.
  const everyNote = useMemo(() => {
    if (removedRows.length === 0) return entries;
    const place = new Map(gone.order.map((id, index) => [id, index]));
    const at = (note: Note) => place.get(note.id) ?? gone.order.length;
    return [...entries, ...removedRows].sort((a, b) => at(a) - at(b));
  }, [entries, removedRows, gone.order]);
  const rows = useMemo(() => (everyNote === entries ? kept : keptEntries(everyNote, book.chapters)), [everyNote, entries, kept, book.chapters]);
  const selectedIds = useMemo(() => {
    const valid = new Set(kept.map((note) => note.id));
    return selected === null ? valid : new Set([...selected].filter((id) => valid.has(id)));
  }, [kept, selected]);
  // The chapter and the search narrow the list first, so each kind's count says how many it would show.
  const matching = useMemo(() => {
    const term = query.trim().toLocaleLowerCase();
    return rows.filter((note) => (!chapterId || note.chapterId === chapterId) && (!term || `${note.quote} ${entryText(note)}`.toLocaleLowerCase().includes(term)));
  }, [rows, chapterId, query]);
  // A removed entry has a row, and is no longer counted, selected or exported.
  const counts = useMemo(() => {
    const byKind: Record<EntryKind | "all", number> = { all: 0, highlight: 0, answer: 0, reflection: 0, bookmark: 0 };
    for (const note of matching) {
      if (goneIds.has(note.id)) continue;
      byKind.all += 1;
      byKind[entryKind(note)] += 1;
    }
    return byKind;
  }, [matching, goneIds]);
  const listed = useMemo(() => (kind === "all" ? matching : matching.filter((note) => entryKind(note) === kind)), [matching, kind]);
  const visible = useMemo(() => listed.filter((note) => !goneIds.has(note.id)), [listed, goneIds]);
  // Here a chapter stands without the contents around it, so one called only "II." says which story it is in.
  const named = useMemo(() => book.chapters.map((chapter) => ({ ...chapter, title: chapterName(book, chapter.id) ?? chapter.title })), [book]);
  const groups = useMemo(() => groupByChapter(listed, named), [listed, named]);
  const allVisibleSelected = visible.every((note) => selectedIds.has(note.id));
  const chapters = useMemo(() => new Map(named.map((chapter) => [chapter.id, chapter.title])), [named]);
  const open = kept.find((note) => note.id === openId) ?? null;

  useEffect(() => {
    const box = dialog.current;
    box?.showModal();
    if (initialDraft) editor.current?.focus();
    // On a touch screen the search would bring up the keyboard over the notes the reader came for.
    else if (window.matchMedia("(pointer: coarse)").matches) box?.focus({ preventScroll: true });
    else search.current?.focus();
    return () => { if (box?.open) box.close(); };
  }, [initialDraft]);

  useEffect(() => {
    if (initialDraft) {
      setDraft(initialDraft);
      setEditId(undefined);
      setText("");
      editor.current?.focus();
    }
  }, [initialDraft]);

  useEffect(() => {
    if (!justSaved) return;
    const saved = kept.findLast((note) => note.mode === "reflection" && note.blockId === justSaved.blockId && note.offset === justSaved.offset
      && note.quote === justSaved.quote && note.text === justSaved.text);
    if (saved) {
      setOpenId(saved.id);
      setJustSaved(null);
    }
  }, [kept, justSaved]);

  useEffect(() => {
    if (focusNote && open) notePane.current?.focus();
    setFocusNote(false);
  }, [focusNote, open]);

  function closeOnBackdrop(event: MouseEvent<HTMLDialogElement>) {
    const box = event.currentTarget.getBoundingClientRect();
    const outside = event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom;
    if (event.target === event.currentTarget && outside) dialog.current?.close();
  }

  function toggle(id: string) {
    setSelected((current) => {
      const next = current === null ? new Set(kept.map((note) => note.id)) : new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function toggleVisible() {
    setSelected((current) => {
      const next = new Set(current ?? kept.map((note) => note.id));
      for (const note of visible) {
        if (allVisibleSelected) next.delete(note.id);
        else next.add(note.id);
      }
      return next;
    });
  }

  function exportSelected() {
    const reader = currentReader() ?? "single";
    const markdown = exportNotebookMarkdown({
      book: { ...book, chapters: named }, entries: kept, selectedIds,
      connections: readConnections(reader).list, words: readWords(reader).list,
      origin: location.origin, me: reader === "single" ? null : reader,
    });
    void saveNotebook(notebookFileName(book, selectedIds.size === kept.length), markdown);
  }

  const rowOf = (id: string, part: string) => listPane.current?.querySelector<HTMLElement>(`[data-entry="${CSS.escape(id)}"] ${part}`);

  /** The list is drawn again at the reader's own word: the rows of what was removed earlier go, and the one that can still be put back stays. */
  function redraw() {
    setGone(({ order }) => ({ notes: [], order }));
  }

  function leaveNote() {
    setSourceError(null);
    connections.clearFailed();
  }

  function openEntry(id: string) {
    setOpenId(id);
    leaveNote();
    // Side by side the list keeps focus, to go on choosing; one at a time, the note takes the list's place and focus.
    setFocusNote(!window.matchMedia(SIDE_BY_SIDE).matches);
  }

  function backToList() {
    const id = openId;
    setOpenId(null);
    leaveNote();
    requestAnimationFrame(() => rowOf(id ?? "", ".notebook__row")?.focus());
  }

  function remove(note: Note) {
    setGone({ notes: [...removedRows, note], order: everyNote.map(({ id }) => id) });
    setTold(`${entryLabel(note)} removed.`);
    actions.remove(note.id);
    setOpenId(null);
    leaveNote();
    // The keyboard goes to Undo in the row that stays. Beside the open note the list is not scrolled to it: it was in
    // sight, or the reader had scrolled away from it.
    const still = window.matchMedia(SIDE_BY_SIDE).matches;
    requestAnimationFrame(() => (rowOf(note.id, ".notebook__put-back") ?? listPane.current)?.focus({ preventScroll: still }));
  }

  function putBack(note: Note) {
    actions.restore();
    setTold(`${entryLabel(note)} put back.`);
    requestAnimationFrame(() => rowOf(note.id, ".notebook__row")?.focus({ preventScroll: true }));
  }

  function startEdit(note: ReflectionNote) {
    setDraft({ chapterId: note.chapterId, blockId: note.blockId, quote: note.quote, offset: note.offset });
    setEditId(note.id);
    setText(note.text);
    requestAnimationFrame(() => editor.current?.focus());
  }

  function cancelDraft() {
    setDraft(null);
    setEditId(undefined);
    setText("");
  }

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!draft || !text.trim()) return;
    actions.saveReflection(draft, text.trim(), editId);
    if (editId) setOpenId(editId);
    else setJustSaved({ ...draft, text: text.trim() });
    cancelDraft();
  }

  async function openSource(passage: Passage) {
    setSourceError(null);
    try {
      if (await actions.openSource(passage)) dialog.current?.close();
      else setSourceError(PASSAGE_GONE);
    } catch {
      setSourceError("Could not open this passage. Try again.");
    }
  }

  return (
    <dialog ref={dialog} className="notebook" tabIndex={-1} data-view={open ? "note" : "list"} aria-labelledby="notebook-title" onClose={onClose} onClick={closeOnBackdrop}>
      <header className="notebook__head">
        <div><h2 id="notebook-title">Notebook</h2><p>{book.title}</p></div>
        <button type="button" className="icon-button" aria-label="Close notebook" onClick={() => dialog.current?.close()}><X size={20} aria-hidden /></button>
      </header>
      {friends && <FriendsRow friends={friends} mine={kept.filter((note) => entryKind(note) === "highlight").length} onSeeMine={() => { setKind("highlight"); redraw(); }} />}
      {/* With nothing in it yet there is nothing to search, filter or export. */}
      {rows.length > 0 && <div className="notebook__tools">
        <label className="notebook__search"><Search size={18} aria-hidden /><span className="visually-hidden">Search notebook</span><input ref={search} type="search" placeholder="Search your notebook" value={query} onChange={(event) => { setQuery(event.target.value); redraw(); }} /></label>
        <label className="notebook__chapter"><span className="visually-hidden">Filter by chapter</span><select value={chapterId} onChange={(event) => { setChapterId(event.target.value); redraw(); }}><option value="">All chapters</option>{named.map((chapter) => <option key={chapter.id} value={chapter.id}>{chapter.title}</option>)}</select></label>
        <button type="button" className="quiet-button notebook__export" disabled={selectedIds.size === 0} onClick={exportSelected}><Download size={18} aria-hidden /> {selectedIds.size === kept.length ? "Export all" : `Export ${selectedIds.size} selected`}</button>
      </div>}
      {/* Nothing is said in a line over the list: it would push every row down as it came, and let them back up as it went. */}
      <p className="visually-hidden" role="status">{connections.said}</p>
      <p className="visually-hidden" role="status">{told}</p>
      {draft && <form className="notebook__editor" onSubmit={save}>
        <div className="notebook__editor-head"><h3>{editId ? "Edit reflection" : "New reflection"}</h3><button type="button" className="icon-button" aria-label="Cancel reflection" onClick={cancelDraft}><X size={18} aria-hidden /></button></div>
        {/* A thought about a chapter as a whole has no passage. */}
        {draft.quote && <blockquote>{draft.quote}</blockquote>}
        <label htmlFor="notebook-reflection">Your reflection</label>
        <textarea ref={editor} id="notebook-reflection" value={text} maxLength={MAX_REFLECTION_CHARS} rows={4} required onChange={(event) => setText(event.target.value)} />
        <div className="notebook__editor-actions"><span>{text.length} / {MAX_REFLECTION_CHARS}</span><button type="submit" className="button" disabled={!text.trim()}>{editId ? "Save changes" : "Save reflection"}</button></div>
      </form>}
      {rows.length > 0 && <div className="notebook__filters">
        <div className="notebook__kinds" role="group" aria-label="Show">
          {KINDS.map(({ value, label }) => (
            <button key={value} type="button" aria-pressed={kind === value} onClick={() => { setKind(value); redraw(); }}>{label} <span>{counts[value]}</span></button>
          ))}
        </div>
        <div className="notebook__list-head">
          <span role="status">{visible.length} {visible.length === 1 ? "entry" : "entries"}</span>
          {visible.length > 0 && (choosing ? (
            <>
              <button type="button" className="link-button" onClick={toggleVisible}>{allVisibleSelected ? "Clear shown" : "Select shown"}</button>
              <button type="button" className="link-button" onClick={() => setChoosing(false)}>Done</button>
            </>
          ) : <button type="button" className="link-button" onClick={() => setChoosing(true)}>Select</button>)}
        </div>
      </div>}
      <div className="notebook__panes">
        <section ref={listPane} className="notebook__list" aria-label="Notebook entries" tabIndex={-1}>
          {rows.length === 0 ? <p className="notebook__empty">No notebook entries yet. Select a passage in the book to highlight or bookmark it, save an explanation, or add a reflection.</p>
            : listed.length === 0 ? <p className="notebook__empty">No entries match these filters.</p>
            : groups.map((group, index) => (
              <section key={group.chapterId} className="notebook__group" aria-labelledby={`${groupId}-${index}`}>
                <h3 id={`${groupId}-${index}`} className="notebook__group-title"><span>{group.title}</span><span>{group.entries.filter((note) => !goneIds.has(note.id)).length}</span></h3>
                <ol className="notebook__entries">
                  {group.entries.map((note) => {
                    const preview = entryPreview(note);
                    // A question or a thought about a chapter as a whole has no passage.
                    const words = <>{note.quote && <span className="notebook__quote">{note.quote}</span>}{preview && <span className="notebook__preview">{preview}</span>}</>;
                    // A removed entry keeps its row and its words, so the row is as tall as it was and the others stay where they are.
                    if (goneIds.has(note.id)) return (
                      <li key={note.id} className="notebook__entry" data-entry={note.id} data-removed="">
                        {choosing && <span className="notebook__select" aria-hidden />}
                        <div className="notebook__row">
                          <span className="notebook__gone">
                            <EntryTag note={note} /><span>Removed</span>
                            {note.id === removed?.id && <button type="button" className="link-button notebook__put-back" aria-label={`Undo: put this ${entryNoun(note)} back`} onClick={() => putBack(note)}><Undo2 size={14} aria-hidden /> Undo</button>}
                          </span>
                          {words}
                        </div>
                      </li>
                    );
                    return (
                      <li key={note.id} className="notebook__entry" data-entry={note.id}>
                        {choosing && <label className="notebook__select"><input type="checkbox" checked={selectedIds.has(note.id)} onChange={() => toggle(note.id)} aria-label={`Select ${entryNoun(note)} from ${group.title}`} /></label>}
                        <button type="button" className="notebook__row" aria-current={note.id === openId ? "true" : undefined} onClick={() => openEntry(note.id)}>
                          <EntryTag note={note} />
                          {words}
                        </button>
                      </li>
                    );
                  })}
                </ol>
              </section>
            ))}
        </section>
        <section ref={notePane} className="notebook__note" aria-label="Selected note" tabIndex={-1}>
          {open ? (
            <NotebookNote
              note={open}
              chapterTitle={chapters.get(open.chapterId) ?? open.chapterId}
              onBack={backToList}
              onOpenSource={() => void openSource(open)}
              onOpenLine={(source) => void openSource(source)}
              titleOf={(id) => chapters.get(id)}
              onEdit={startEdit}
              onRemove={() => remove(open)}
              connections={connections}
              onConnect={() => setSourceError(connections.connect(open))}
              error={(sourceError ?? connections.failed) && <p className="inline-error notebook__error" role="alert">{sourceError ?? connections.failed}</p>}
            />
          ) : (
            <div className="notebook__placeholder">
              <BookOpenText size={28} aria-hidden />
              <p>{rows.length === 0 ? "Your highlights, bookmarks, saved answers and reflections will be kept here." : "Choose a note to read it here."}</p>
            </div>
          )}
        </section>
      </div>
      {/* Under the list and the note: "Notes saving" comes and goes with every change, and here it takes its room from the foot and moves no row. */}
      {(rows.length > 0 || syncState.phase !== "saved") && <div className="notebook__sync"><NoteSyncStatus state={syncState} onRetry={actions.retry} onDiscard={actions.discard} /></div>}
    </dialog>
  );
}
