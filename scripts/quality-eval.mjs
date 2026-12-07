import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { link, mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { parsePdf } from "../server/parser/index.ts";
import { findRegressions, scoreDocument, summarize } from "./quality-metrics.mjs";

const { values: { compare } } = parseArgs({ options: { compare: { type: "boolean" } } });
const corpus = new URL("../e2e/fixtures/quality/", import.meta.url);
const results = new URL("../e2e/quality-results/", import.meta.url);
await mkdir(results, { recursive: true });
const reports = (await readdir(results)).filter((name) => /^\d{4}-\d\d-\d\dT.*Z\.json$/.test(name)).sort();
const previousName = compare && reports.at(-1);
const previous = previousName ? JSON.parse(await readFile(new URL(previousName, results), "utf8")) : null;
const timestamp = new Date().toISOString();
const ocr = spawnSync("tesseract", ["--version"], { encoding: "utf8" });
const documents = [];
const files = (await readdir(corpus)).filter((name) => name.endsWith(".json")).sort();
if (!files.length) throw new Error("The quality corpus is empty");

for (const file of files) {
  const name = file.slice(0, -5);
  try {
    const raw = await readFile(new URL(file, corpus));
    const { pdf, pages, requiresOcr } = JSON.parse(raw);
    const path = fileURLToPath(new URL(pdf, corpus));
    const fingerprint = createHash("sha256").update(raw).update(await readFile(path)).digest("hex");
    if (requiresOcr && ocr.error?.code === "ENOENT") {
      documents.push({ name, fingerprint, status: "skipped", reason: "Tesseract is not installed" });
      continue;
    }
    const start = performance.now();
    const book = await parsePdf(path);
    const seconds = (performance.now() - start) / 1000;
    const scores = scoreDocument(pages, book, seconds);
    documents.push({ name, fingerprint, status: "ok", seconds, ...scores });
  } catch (error) {
    documents.push({ name, status: "failed", reason: error.message });
  }
}

const completed = documents.filter((doc) => doc.status === "ok");
const pages = completed.flatMap((doc) => doc.pages);
const overall = summarize(pages, completed.reduce((total, doc) => total + doc.seconds, 0));
const percent = (value) => value == null ? "n/a" : (value * 100).toFixed(3) + "%";
function row(name, pageCount, metrics) {
  return {
    document: name, pages: pageCount, "strict CER": percent(metrics.strictCer),
    "norm CER": percent(metrics.normalizedCer), leaked: metrics.leaked, missing: metrics.missing,
    labels: percent(metrics.labelAccuracy), "note P": percent(metrics.linkPrecision),
    "note R": percent(metrics.linkRecall), "s/page": metrics.secondsPerPage?.toFixed(3) ?? "n/a",
  };
}
console.table([
  ...documents.map((doc) => doc.status === "ok" ? row(doc.name, doc.pages.length, doc.metrics) : { document: doc.name, status: doc.status + ": " + doc.reason }),
  row("Overall", pages.length, overall),
]);

const regressions = [];
const unscored = [];
if (previous) {
  for (const old of previous.documents.filter((doc) => doc.status === "ok")) {
    const current = documents.find((doc) => doc.name === old.name);
    if (!current) {
      regressions.push({ document: old.name, metric: "fixture removed" });
      continue;
    }
    if (current.status !== "ok" || current.fingerprint !== old.fingerprint || previous.version !== 1) {
      unscored.push(old.name);
      continue;
    }
    for (const metric of findRegressions(old.metrics, current.metrics)) {
      regressions.push({ document: old.name, metric, before: old.metrics[metric], after: current.metrics[metric] });
    }
  }
  console.log(`Compared with ${previousName}: ${regressions.length} regression(s).`);
  if (regressions.length) console.table(regressions);
  if (unscored.length) console.log("Changed or unavailable fixtures skipped in comparison:", unscored.join(", "));
} else if (compare) {
  console.log("First run. Saving the baseline for the next comparison.");
}

const report = {
  version: 1, timestamp, node: process.version, tesseract: ocr.stdout?.split("\n")[0] || null,
  ocrLanguage: process.env.DEEPREAD_OCR_LANG || "eng",
  documents, overall, comparedWith: previousName || null, regressions, unscored,
};
const filename = timestamp.replaceAll(":", "-") + ".json";
// Publish the report only after every byte is on disk so another run can read it.
const pending = new URL(`.${filename}.${process.pid}.tmp`, results);
try {
  await writeFile(pending, JSON.stringify(report, null, 2) + "\n", { flag: "wx" });
  await link(pending, new URL(filename, results));
} finally {
  await rm(pending, { force: true });
}
console.log(`Saved e2e/quality-results/${filename}`);
if (documents.some((doc) => doc.status === "failed") || regressions.length) process.exitCode = 1;
