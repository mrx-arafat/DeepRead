// Rates use Unicode code points. Block.noteRefs offsets use UTF-16, as in String.slice.
export const normalize = (text) => text.normalize("NFC").replace(/\s+/gu, " ").trim();
const rate = (count, total) => total ? count / total : null;

export function characterErrors(reference, actual) {
  const left = Array.from(reference);
  const right = Array.from(actual);
  const chars = left.length;
  let start = 0;
  let leftEnd = left.length;
  let rightEnd = right.length;
  while (start < leftEnd && start < rightEnd && left[start] === right[start]) start++;
  while (leftEnd > start && rightEnd > start && left[leftEnd - 1] === right[rightEnd - 1]) {
    leftEnd--;
    rightEnd--;
  }

  // A single row suffices for Levenshtein distance.
  const width = rightEnd - start;
  const row = Uint32Array.from({ length: width + 1 }, (_, column) => column);
  for (let i = start; i < leftEnd; i++) {
    let diagonal = row[0];
    row[0] = i - start + 1;
    for (let j = 1; j <= width; j++) {
      const above = row[j];
      row[j] = left[i] === right[start + j - 1] ? diagonal : 1 + Math.min(diagonal, above, row[j - 1]);
      diagonal = above;
    }
  }
  return { edits: row[width], chars };
}

function referenceText(page) {
  const notes = (page.footnotes ?? []).map(({ marker, text }) => marker + " " + text);
  return [...page.body, ...notes].join(" ");
}

function blocksByPage(truth, blocks) {
  const pages = truth.map(() => []);
  for (const block of blocks) {
    if (!pages[block.page - 1]) throw new Error(`Block ${block.id} has invalid physical page ${block.page}`);
    if (block.text || block.noteRefs?.length) pages[block.page - 1].push(block);
  }

  // Blocks carry only their starting page. A unique opening phrase of the next
  // printed page can locate a break inside the preceding page's final block.
  for (let i = 1; i < truth.length; i++) {
    const previous = pages[i - 1];
    const last = previous.at(-1);
    const opening = normalize(truth[i].body[0] ?? "").split(" ").slice(0, 6);
    if (!last || !opening[0]) continue;
    const pattern = new RegExp("(?<=\\s)" + opening.map(RegExp.escape).join("\\s+") + "(?![\\p{L}\\p{N}])", "gu");
    if (normalize(pages[i][0]?.text ?? "").startsWith(opening.join(" "))) continue;
    const matches = [...last.text.matchAll(pattern)];
    if (matches.length === 1 && last.text.slice(0, matches[0].index).trim()) {
      const at = matches[0].index;
      const refs = last.noteRefs ?? [];
      previous[previous.length - 1] = {
        ...last, text: last.text.slice(0, at).trimEnd(),
        noteRefs: refs.filter((ref) => !(ref.start >= at)),
      };
      pages[i].unshift({
        ...last, text: last.text.slice(at),
        noteRefs: refs.filter((ref) => ref.start >= at).map((ref) => ({ ...ref, start: ref.start - at, end: ref.end - at })),
      });
    }
  }
  return pages;
}

function missingPhrases(body, actual) {
  const next = new Map();
  return body.filter((phrase) => {
    const text = normalize(phrase);
    const at = actual.indexOf(text, next.get(text) ?? 0);
    if (at < 0) return true;
    next.set(text, at + text.length);
    return false;
  });
}

function leaksOnPage(phrases, reference, actual) {
  const leaks = [];
  for (const phrase of phrases) {
    // A folio "2" must not match "12". Discount occurrences in the expected text.
    const needle = new RegExp("(?<![\\p{L}\\p{N}])" + RegExp.escape(normalize(phrase)) + "(?![\\p{L}\\p{N}])", "gu");
    const extra = [...actual.matchAll(needle)].length - [...reference.matchAll(needle)].length;
    for (let i = 0; i < extra; i++) leaks.push(phrase);
  }
  return leaks;
}

function scoreLinks(page, blocks, byId) {
  const notes = page.footnotes ?? [];
  const matched = new Set();
  let predicted = 0;
  for (const block of blocks) {
    for (const ref of block.noteRefs ?? []) {
      predicted++;
      if (!Number.isInteger(ref.start) || !Number.isInteger(ref.end) || ref.start < 0 || ref.end <= ref.start || ref.end > block.text.length) continue;
      const target = byId.get(ref.target);
      if (target?.format !== "footnote" || target.page !== page.page || block.format === "footnote") continue;
      const marker = block.text.slice(ref.start, ref.end);
      const targetText = normalize(target.text);
      const before = block.text.slice(0, ref.start).trimEnd().match(/\S+$/u)?.[0] ?? "";
      const context = new RegExp("(?:^|\\s)" + RegExp.escape(before) + "\\s*" + RegExp.escape(marker) + "(?!\\d)", "u");
      if (!page.body.some((phrase) => context.test(phrase))) continue;
      const index = notes.findIndex((note, i) => {
        if (matched.has(i) || marker !== note.marker) return false;
        const bare = targetText.replace(new RegExp("^" + RegExp.escape(marker) + "[.)]?\\s*", "u"), "");
        return targetText === normalize(note.text) || bare === normalize(note.text);
      });
      if (index !== -1) matched.add(index);
    }
  }
  return { expected: notes.length, predicted, correct: matched.size };
}

export function scoreDocument(truth, book, seconds = 0) {
  if (truth.length !== book.pageCount || truth.some((p, i) => p.page !== i + 1)) {
    throw new Error(`Ground truth must cover all ${book.pageCount} physical pages in order`);
  }
  const blocks = book.chapters.flatMap((chapter) => chapter.blocks);
  const byId = new Map(blocks.map((block) => [block.id, block]));
  const hasRefs = blocks.some((block) => Array.isArray(block.noteRefs));
  const grouped = blocksByPage(truth, blocks);
  const pages = truth.map((page, i) => {
    const reference = referenceText(page);
    const expected = normalize(reference);
    const text = grouped[i].map((block) => block.text).filter(Boolean).join(" ");
    const actual = normalize(text);
    return {
      page: page.page,
      strict: characterErrors(reference, text),
      normalized: characterErrors(expected, actual),
      leaks: leaksOnPage(page.notContent, expected, actual),
      missingPhrases: missingPhrases(page.body, actual),
      hasLabels: book.pageLabels != null,
      expectedLabel: page.label ?? null,
      actualLabel: book.pageLabels?.[page.page] ?? null,
      hasRefs,
      links: scoreLinks(page, grouped[i], byId),
    };
  });
  return { pages, metrics: summarize(pages, seconds) };
}

export function summarize(pages, seconds) {
  const sum = (get) => pages.reduce((total, page) => total + get(page), 0);
  const labels = pages.filter((p) => p.expectedLabel !== null);
  const correct = sum((p) => p.links.correct);
  const predicted = sum((p) => p.links.predicted);
  const expected = sum((p) => p.links.expected);
  const hasRefs = pages.some((p) => p.hasRefs);
  return {
    strictCer: rate(sum((p) => p.strict.edits), sum((p) => p.strict.chars)),
    normalizedCer: rate(sum((p) => p.normalized.edits), sum((p) => p.normalized.chars)),
    leaked: sum((p) => p.leaks.length),
    missing: sum((p) => p.missingPhrases.length),
    labelAccuracy: pages.some((p) => p.hasLabels) ? rate(labels.filter((p) => p.expectedLabel === p.actualLabel).length, labels.length) : null,
    linkPrecision: hasRefs ? rate(correct, predicted) : null,
    linkRecall: hasRefs ? rate(correct, expected) : null,
    wrongLinks: predicted - correct,
    secondsPerPage: rate(seconds, pages.length),
  };
}

export function findRegressions(before, after) {
  const worse = [];
  for (const key of ["strictCer", "normalizedCer", "leaked", "missing", "wrongLinks"]) {
    if (before[key] != null && after[key] > before[key]) worse.push(key);
  }
  for (const key of ["labelAccuracy", "linkPrecision", "linkRecall"]) {
    if (before[key] != null && (after[key] ?? 0) < before[key]) worse.push(key);
  }
  return worse;
}
