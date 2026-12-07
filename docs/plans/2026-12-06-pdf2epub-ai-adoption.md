# Adopting ideas from pdf2epub-ai

Research date: 2026-12-06. Reference: https://github.com/tajirhas9/pdf2epub-ai at `40b324e`. DeepRead at `6be9216`.

## Ground rules

- **Licence.** pdf2epub-ai is PolyForm Noncommercial 1.0.0. DeepRead is MIT. We re-implement ideas from observed behaviour and our own specs. No code, prompts, schemas, fixtures or thresholds are copied verbatim. Thresholds below are the reference's starting points, calibrated for PaddleOCR. They must be re-tuned for Tesseract against our own corpus.
- **Stored books are not reparsed.** Notes anchor by `chapterId` + `blockId` + UTF-16 `offset` + literal `quote` (`shared/types.ts`, `NotePassage`, `HighlightNote`, `ReflectionNote`). Progress anchors by `chapterId` + `blockId` + `offset`. Any change to the text, order or IDs of a stored book can silently move or break those anchors. Parser improvements therefore reach **new uploads only**.
- **Local by default.** PDF import and OCR never leave the machine today (`docs/pdf-import.md`). Anything that sends page images to a model is opt-in and admin-controlled, and must work with a local OpenAI-compatible server (Ollama, LM Studio, llama.cpp).
- Repo rules from `docs/ROADMAP.md` apply: tests first for logic, one test file per module, Conventional Commits with a why, no em dashes.

## What DeepRead already has (do not rebuild)

Running header/footer/page-number removal (`removeHeadersFooters`), prose columns, tables, figures with captions and label OCR, Tesseract OCR for scans and garbled text layers (`textQuality`), fake-space repair (`repairFakeSpaces`), paragraph continuation across pages (`continuesAcrossPage`), outline and front/back matter, Original pages view with a selectable overlay, coverage check (`checkCoverage`).

## Ranked features to adopt

Ranked by reader value against cost, with two filters: does it change stored text of existing books, and does it send pages off the machine. Features that do neither come first.

| # | Feature | Reader value | Effort | Changes old books? | Leaves machine? |
|---|---|---|---|---|---|
| 0 | Page-aligned quality corpus and CER harness | Enables everything else | S-M | No | No |
| 1 | EPUB 3 export (owner-only download) | High: take a cleaned book to any e-reader | M | No | No |
| 2 | Printed page labels ("p. 47", "xii") | High: citations, page-list in EPUB, matches the paper book | S | Additive field, new uploads | No |
| 3 | Footnote links (marker to note, and back) | High for nonfiction and scholarship | M | Additive, new uploads | No |
| 4 | Per-page quality flags and source boxes (bbox, OCR confidence, reason) | Medium alone; prerequisite for 6 and better warnings | M | Additive sidecar | No |
| 5 | Parser repairs: glued-word splitting, drop caps, vertical margin text, orphan-line rescue, hidden OCR layer as hint, figure float-left/right layout | Medium-High on scans | M each | New uploads | No |
| 6 | Optional vision-LLM page review with validated edit ops | High on bad scans, low on clean PDFs | L | Needs a product decision (below) | Yes, opt-in |
| 7 | EPUB import (DRM-free reflowable 2/3) | High long-term | L | No | No |
| 8 | Language/direction tags per passage, embedded RTL font | Medium, only if users import RTL books | M | New uploads | No |
| 9 | Two-page spread stitching, special-glyph resolution | Niche (old magazines, religious texts) | L | New uploads | Spread fallback may |

Notes on the ranking:

- **Vision review is not ranked first on purpose.** The reference's validator requires >= 0.55 similarity and a 0.4 to 2.5 length ratio, but it waives both for low-confidence or empty blocks, which are the blocks review exists for. That is where invented text slips through. Our port must keep a guard there (for example: require Tesseract word agreement, cap insertions, or show such edits as suggestions only). The reference's own numbers (authors', not measured here): 2.5k to 7k prompt tokens per page; 70 to 110 s/page on a small local model; about 3 s/page on a cloud API with thinking off.
- **Language tags (8)** were first proposed because of Bangla/Arabic/Urdu. `LANGUAGES` in `shared/types.ts` is the reader's explanation language, not evidence of RTL source books. Rank it up only if users actually import RTL books.
- **Spreads and glyphs (9)** need OpenCV-class image work. Skip until the corpus shows demand.

## Phases

### Phase 0. Quality corpus (S-M)
- `e2e/fixtures/quality/`: redistributable PDFs (Gutenberg, generated, one scan, one with a plausible-but-wrong hidden layer, one with footnotes and Roman folios) plus per-page JSON ground truth: body text in order, `notContent` strings (running heads), expected footnote links, expected printed labels.
- `scripts/quality-eval.mjs`: runs `parsePdf`, reports CER (Levenshtein / reference length, strict and normalized), leaked-heading count, link precision/recall, label accuracy, seconds per page. Saves results and flags regressions vs the last run.
- Exit: baseline numbers recorded for the current parser.

### Phase 1. EPUB export (M)
- `server/epub-export.ts`: one XHTML per chapter, `epub:type` front/body/back matter, headings, runs to `<b>/<i>/<u>` and CSS families, list items (printed marker kept, generated marker hidden), `<pre><code>`, tables from `rows` (fall back to `<pre>` when cells do not rebuild `block.text`), figures with alt and captions, cover, nav TOC, page-list (PDF page N until Phase 2 lands).
- Zip: add a direct production dependency (`zip-stream` or a small writer on Node 24 `zlib.crc32` + `deflateRaw`). The libraries in `node_modules` today come in only transitively. `mimetype` stored first, uncompressed.
- `GET /api/books/:id/export.epub`: owner-only like the source PDF (shared id 403, ended share 404), streamed, concurrency-capped. Notes stay out of v1; the notebook Markdown export already covers them.
- Tests: reopen the zip, parse every XML file, resolve every manifest/spine/fragment reference. EPUBCheck runs in CI only (Java is not installed locally).
- Exit: an illustrated book opens with working TOC and figures in two independent readers.

### Phase 2. Printed page labels (S)
- `removeHeadersFooters` already computes the printed-number offset from the physical page and discards it. Keep it: add `pageLabels?: Record<number, string>` to `ParsedBook` (observed vs inferred kept distinct, numbering restarts handled per run, Roman front matter).
- Show labels in Original pages, search results, notebook source lines; use them in the EPUB page-list.
- Exit: label accuracy measured on the corpus.

### Phase 3. Footnote links (M)
- Capture superscript/raised markers before they are dropped (the suppression paths in `buildLines`), match them to deferred note blocks on the same page by number, recover a missing number only when unique.
- Additive model: `runs` entry or `noteRefs?: { start; end; target: blockId }[]` on the block. Old books render unchanged.
- Reader: tap a marker to open the note in a popover, back link from the note. EPUB: `noteref`/`footnote` with cross-file link rewriting.
- Exit: link precision >= 0.95 on the corpus (a wrong link is worse than none).

### Phase 4. Quality flags and source boxes (M)
- Carry Tesseract word confidence (currently dropped after the < 30 filter in `ocrTsvItems`), per-page coverage counters (computed always, not only below 97%), and per-block page fragments with normalized boxes into an owner-scoped sidecar, not into chapter JSON.
- Use them for clearer per-page warnings now, and as the page selector for Phase 6.

### Phase 5. Local parser repairs (M each, ship one at a time against the corpus)
Glued-word splitting with a word-frequency table (licence-checked, per language), drop-cap and vertical-margin handling, orphan-line rescue (no recognized text silently lost), hidden OCR layer used as a per-word hint rather than trusted, figure float-left/right choice from side-by-side text. Each one must improve its corpus slice and not regress clean born-digital books.

### Phase 6. Optional vision review (L)
- Provider: extend `LlmRequest` (today `system` + `user` strings only) with image parts and a JSON-schema request, for OpenAI-compatible and Anthropic paths; Claude Code / Codex CLI image input is a later, separately tested adapter. Schema fallback: json_schema, then json_object, then prompt-only, with one repair retry.
- Pages: flagged pages only (Phase 4), page render via `server/source-page.ts` in a new image-only mode, plus 1-3 zoomed crops of flagged blocks.
- Ops (our own schema): `edit` (unique find/replace), `fix_text`, `set_role` (hide running matter), `set_heading`, `alt_text`, `flag`. No reorder or merge in v1 (they break multi-block anchors). Validator rejects unknown ids, non-unique finds, text/visual conversion, and keeps a guard on low-confidence blocks.
- Job: owner starts it, `202` + status URL, results persisted per page under the book prefix (encrypted, quota-counted), resumable after restart, cancel on book/profile deletion, provider and model pinned for the whole job, page and spend caps.
- Admin: off by default, endpoint/model, which profiles, flagged vs all, limits, a synthetic image test.

### Phase 7. EPUB import (L, separate decision)
`yauzl` + `sax` as direct dependencies, spine + nav/NCX to chapters, XHTML to blocks, figures into `figures/<hash>.png`, cover. Refuse DRM, cap entries/bytes/pixels/XML depth, block DTDs and external resources, run in an isolated worker with a timeout. Requires `sourceFormat: "pdf" | "epub"` and making `Block.page` and Original pages optional across reader, shares and routes.

## Decisions needed

1. **Order:** EPUB export first (no model change, quick visible win) or AI review first (biggest quality jump on scans, largest risk)?
2. **Models for review:** local only (Ollama/LM Studio), or cloud APIs allowed when the admin opts in?
3. **How review results reach the reader:**
   - a. *Review before first open:* the book shows "Improving text, n/m pages" and opens after; no notes exist yet, so edits are applied directly. Cheapest.
   - b. *Suggestions only:* the owner sees diffs on Original pages and accepts them; accepted edits apply only where no note or progress anchors the block, or remap offsets.
   - c. *Reviewed editions:* a new immutable edition alongside the original; old anchors stay valid; migration later. Safest and most expensive.
4. **EPUB import:** in scope now, or after export ships?

## Research artifacts

Full worker reports (local scratch, not committed): pdf2epub-ai technique inventory with thresholds; DeepRead gap and anchor analysis; EPUB export/import design.
