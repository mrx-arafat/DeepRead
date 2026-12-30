# PDF content preservation

DeepRead previously emitted only headings and paragraphs. That discarded illustrations, flattened code and lists, combined prose columns, and rejected scanned pages. This implementation extends the existing PDF.js pipeline instead of replacing it with a service that would send private books elsewhere or rewrite their words.

## Research and decisions

- PDF.js exposes page text, graphics operators, transforms and rendering through [PDFPageProxy](https://mozilla.github.io/pdf.js/api/draft/module-pdfjsLib-PDFPageProxy.html). The implementation was checked against the installed `pdfjs-dist` 6.3.289 source: its `constructPath` arguments include local bounds, and optimized image operations need their own transforms.
- [Tesseract TSV output](https://tesseract-ocr.github.io/tessdoc/Command-Line-Usage.html#tsv-output) gives word boxes and confidence. Mapping those boxes back to PDF coordinates lets the existing paragraph and chapter heuristics operate on recognized text. Low-confidence words are discarded. Native selectable text stays the preferred source.
- PDF.js font objects identify bold, italic, serif, sans and monospace glyphs. Where more than half of the letters outside headings are bold, that is the book's plain weight: only headings stay bold, also in a book that is on the shelf already. Exact character ranges project these styles onto normalized text, including repaired line-end hyphens. Relative size, alignment and captions retain their hierarchy while reader font and prose-alignment preferences remain effective.
- Styled spans and semantic table cells retain the exact `block.text` content. Shared DOM mapping translates between nested text nodes and logical character offsets for selections, highlights, speech, search, notebook links and saved positions. Printed Markdown remains literal; PDFs do not supply Markdown source semantics.
- Figures are rendered from the source page, preserving masks, vector graphics and colors. Transform-aware crops retain their placement; nearby vector primitives are combined. Backgrounds, thin rules and very small ornaments are excluded. This is a conservative heuristic, not a complete PDF layout engine.

## Data and permissions

`Block` remains backward compatible: old heading/paragraph books require no migration. New code blocks preserve newlines and indentation; list paragraphs retain their printed markers. Image blocks have empty text and separate image metadata. OCR labels absent from the native text layer become ordinary selectable `figure-text` paragraphs after the figure.

Source-relative typography and inline runs preserve emphasis and font families. Strong repeated cell geometry becomes semantic tables with tabs/newlines in the exact selectable text; conservative thresholds protect prose columns and contents pages. Captions remain alongside figures. Reflow uses installed reading fonts in the source family rather than distributing arbitrary embedded font files.

New PDF imports preserve footnote markers in the text. A marker opens a preview with a link to its note: one in small print on the same page, or one in a list of notes at the end of the chapter. A number printed as large as the text counts as a marker too, where a list of notes proves it. Notes at the end of the book are matched to their chapter, and stored; the page does not open them yet. The note links back to the marker. Ambiguous markers remain plain text. Read-aloud skips linked markers and keeps word highlights aligned with the printed text.

The parser supplies PNGs temporarily. `library.add` deduplicates them by SHA-256, writes them under `books/<id>/figures/<hash>.png`, and stores only relative paths in `book.json`. Their bytes count against the storage limit. ObjectStore storage, scoped profiles, encryption, copying and deletion apply to these assets as they do to the rest of each book.

`GET /api/books/:id/figures/:name` uses the reader's shelf permissions. Shared readers may see figures while a share remains active; they still cannot fetch the owner's source PDF. The route accepts only hash-named PNGs and requires private cache revalidation. The renderer accepts only book-relative asset paths.

New PDF imports also write `books/<id>/diagnostics.json`. The owner can fetch it at `GET /api/books/:id/diagnostics`. A current share receives 403, and a book without diagnostics receives 404. The sidecar counts toward the storage limit and follows the book through encryption, copying, and deletion.

Each block has a bounding box for each physical page it occupies. Coordinates run from 0 to 1 from the top left of the displayed page, accounting for cropping and rotation. Native text boxes use font metrics. OCR boxes use measured word positions. Coverage measures how many source letters and digits reached the reader. Only page numbers and lines that are clearly running heads or feet are left out of the count; in doubt a line is kept, and counted. It is absent when a page has no source letters or digits to count. Figure labels do not inflate native text coverage.

The page records its text source and the mean confidence of accepted OCR words. A block is flagged when its lowest word confidence falls below 60 or its word average falls below 75. Import warnings name pages with weak recognition, failed OCR, less than 97 percent coverage, or a single line of text that was lost. They also report how many OCR words were discarded. A page that is not read in time is read once more after all the others; one that still cannot be read keeps its place in the book, which says so and links to the original page, and the import names it. Reading a book again never puts such a gap in place of a page that was there. Existing books keep their original chapters and warnings.

Each chapter offers **Original pages**: an accessible modal with page navigation and zoom displays the actual source page, including its embedded fonts, underline rules, tables, equations and complex placement. `GET /api/books/:id/pages/:page` applies those same shelf permissions and private cache revalidation. Two concurrent source-page slots cover storage downloads, rendering and temporary cleanup across profiles. Render workers have hard time and image-size limits. A small memory cache avoids repeated rendering without storing more book assets or bypassing revocation.

New PDF imports keep printed page labels when at least three pages in a run show the same numbering offset. Roman front matter and Arabic restarts can each form a run. The parser fills gaps of up to three pages between matching observations. Original pages shows the printed label alongside the PDF position, and uses the PDF page number when the label is unknown. The page input always takes the physical PDF page.

Original pages also places transparent selectable text directly over the printed words. Native PDF text uses transformed positions, font ascent, and rotation; scanned words use local OCR boxes. The image supplies the visible typography, while the overlay supports selection and copying at the same position. It scales with the image during zoom and mobile resizing. `GET /api/books/:id/pages/:page/text` shares the image renderer and its limits, cache, and permissions. Failed text extraction keeps the original image available. Selection in this view is for copying; annotations and reading tools remain in the reflowed reader, where their stable block offsets are stored.

## Local OCR and resource limits

Install Tesseract on the server (`sudo apt-get install tesseract-ocr tesseract-ocr-eng` on Ubuntu/Debian, or `brew install tesseract` on macOS). English is the default. Install additional language data and set `DEEPREAD_OCR_LANG=eng+ben`, for example, for English and Bangla. OCR never uses the configured AI helpers or an external service.

PDF parsing retains worker isolation and a hard timeout. Rendering is capped at four million pixels and 2400 pixels per side. Each crop is capped at 2 MiB; the book has a count and byte budget. Up to two ordinary figures per page undergo label OCR; complete scans use page OCR. OCR has a subprocess watchdog and bounded output; its independent timer terminates Tesseract and removes temporary files even if the PDF worker is terminated. Page processing shares a deadline across graphics, rendering and OCR. Missing OCR, bad language data or failed figures yield explicit warnings rather than losing native book text.

An original scan is retained as an image alongside its recognized text. Image-only books with no usable recognized text are still rejected. Books already stored are not reparsed, because changing their block IDs or text could invalidate existing notes and progress.

## Focused verification

Generated PDFs cover prose columns, list continuations, monospace code, figure placement, OCR and blank pages. Reader checks cover private image rendering, page boundaries, voice filtering, multiline code notes, highlights spanning figures, text search, translation, and saved positions. Shared-book route tests cover asset access and revocation. The `pdf-content` browser journey checks real PDF upload, loaded private assets, figure order and desktop/mobile layouts. Run it with `node scripts/e2e-runner.mjs pdf-content`.

Complex magazine layouts, merged table cells, arbitrary embedded fonts, equations and underline rules are preserved in **Original pages**, with conservative reflow approximations. Handwriting and automatic rotated-scan correction remain recognition limitations. OCR output should be checked against the source page when accuracy matters.

## Reflowable EPUB imports

DeepRead also accepts DRM-free EPUB 2 and 3 files. New EPUB imports keep their original bytes in `source.epub`. The package supplies the title, creators, language and reading order. The reader uses the same chapter text, highlights and saved positions as it does for PDFs. Inline styles and footnote markers use UTF-16 offsets in that text. Figures become private PNG assets. A supplied cover can be restored after choosing a custom picture. Books without a usable cover get the generated cloth cover.

The EPUB navigation document or NCX supplies chapter titles and section breaks. Tiny untitled continuations can join an adjacent chapter. A referenced footnote in a separate non-linear XHTML file appears once, with the chapter that first cites it. For EPUBs, `pageCount` is the resulting chapter count. Each block's `page` and its chapter's `startPage` and `endPage` hold that chapter's 1-based ordinal. The reader hides Original pages and printed page labels for these books. Screen-by-screen reading still works. Books stored without `sourceFormat` use the PDF behavior.

Import runs locally in a worker with a five-minute hard timeout. The archive is read by entry without extracting files to disk. Limits are 10,000 entries, 256 MiB of inflated data, 8 MiB per XML document, 32 MiB per image, 25 million pixels per image and 256 nested XML elements. Fixed-layout books, encrypted entries and custom XML entities are refused. Declared font obfuscation is allowed only for fonts, which are skipped. Scripts, forms, frames, SVG and remote resources are omitted. Supported figures include PNG, JPEG, GIF and WebP. Images beyond the pixel or normalized PNG budget are omitted with a warning.
