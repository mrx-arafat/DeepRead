# Collections: more than one source of books

Status: proposed, 2026-12-23.

## Goal

The window that was called "Free classics" is now "Collections".
It can hold several sources of books: the built-in classics, a folder of your own books, and online libraries.
A reader picks a source, narrows by category or search, and adds a book to their shelf.

## Today

- One source: 14 volumes listed in `shared/catalog.ts`, fetched from Project Gutenberg when added (`server/catalog-fetch.ts`, fixed list of allowed hosts).
- A book added this way keeps `catalogId` (the Gutenberg number), so it is never added twice.
- The whole list ships to the browser, which works for 14 books and not for thousands.

## Design

The server has one source interface with two calls:

- `list(query, category, cursor)` returns one page of entries: id, title, author, format, language, licence note and cover.
- `fetch(id)` returns the file, which then goes through the same import path as an upload.

A book's identity is `source:id`, for example `gutenberg:375` or `folder:<sha256>`.
An old `catalogId` without a prefix means `gutenberg`.
The browser never sends an address or a file path, only a source name and an id, as today.
Search and paging run on the server.

The window reads Collections, then source, then category, then book.
One book at a time fills the window, in its own colours, and a strip below holds the rest.
A book nobody has drawn a cover for uses its own cover, or a plain dark one.
With one source there is no source switcher, only its name.

## Phases

### 1. Rename and group (this release)

Done when: the button and the window say "Collections", and "Free classics" is listed as a source inside.

### 2. Source interface

Move Gutenberg behind the interface, add prefixed ids, and search and page on the server.
Done when: the window looks the same, adding a book twice still gives one book, and a test source with 5,000 entries stays fast on a phone.

### 3. Your own folder

The server indexes one folder (`DEEPREAD_LIBRARY_DIR`): EPUB and PDF, title and author from each file, the index kept on disk and rebuilt on demand.
Only files found by the index can be fetched, so no request can name a path.
Done when: a folder with thousands of books is searchable and any one of them adds in one click.

### 4. Online libraries

Read OPDS, the common catalogue feed for book libraries (Calibre's content server and Project Gutenberg publish one).
Only the admin can add a library.
The server fetches over https only, refuses private network addresses, re-checks every redirect, and limits size and time.
Check each library's terms before adding it.
Done when: one OPDS library can be browsed, searched and added from.

## Decisions needed before phase 3

1. Where is the book folder, and which formats are in it?
2. Should the public site read it, or only a copy running on your computer?
   The server cannot reach a folder on your computer, so the public site would need those files uploaded (storage cost) or synced.
3. Who may see each source: only you, or every profile?
4. May you share those books with other people?
   If not, that source stays private to you.
