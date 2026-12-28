// Copies an app's real look into a prototype folder: its compiled CSS as app.css, the fonts that CSS uses, and its icons as icons.js.
// Usage: node collect-look.mjs <folder with the built css> <prototype folder> [--icons <app folder> <IconName> ...]
// Icons come from lucide-react, the app's own copy. For another icon library, copy the SVG markup from the running app.
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { basename, dirname, join, resolve } from "node:path";

const args = process.argv.slice(2), split = args.indexOf("--icons");
const [built, out] = split < 0 ? args : args.slice(0, split);
if (!built || !out) { console.error("Usage: node collect-look.mjs <built css folder> <prototype folder> [--icons <app folder> <IconName> ...]"); process.exit(2); }

const files = readdirSync(built, { recursive: true }).map(String);
const sheets = files.filter((file) => file.endsWith(".css")).sort((a, b) => basename(b).startsWith("index") - basename(a).startsWith("index"));
if (!sheets.length) { console.error(`No .css file under ${built}. Build the app first, or save the CSS of the running page.`); process.exit(1); }
mkdirSync(join(out, "fonts"), { recursive: true });
const fonts = new Set(), missing = new Set();
const css = sheets.map((sheet) => readFileSync(join(built, sheet), "utf8").replace(/url\((["']?)([^"')]+\.(?:woff2?|ttf|otf))(?:[?#][^"')]*)?\1\)/g, (whole, _quote, path) => {
  if (/^(data:|https?:)/.test(path)) return whole;
  const near = resolve(join(built, dirname(sheet)), path), name = basename(path);
  const from = existsSync(near) ? near : files.filter((file) => basename(file) === name).map((file) => join(built, file))[0];
  if (!from) { missing.add(path); return whole; }
  copyFileSync(from, join(out, "fonts", name));
  fonts.add(name);
  return `url("fonts/${name}")`;
})).join("\n");
writeFileSync(join(out, "app.css"), css);
console.log(`app.css from ${sheets.length} files, ${fonts.size} fonts${missing.size ? `, not found: ${[...missing].join(", ")}` : ""}`);

if (split >= 0) {
  const [app, ...names] = args.slice(split + 1);
  const load = createRequire(join(resolve(app), "package.json"));
  const { createElement } = load("react"), { renderToStaticMarkup } = load("react-dom/server"), icons = load("lucide-react");
  const unknown = names.filter((name) => !icons[name]);
  if (unknown.length) { console.error(`No such icon: ${unknown.join(", ")}`); process.exit(1); }
  // A script and not JSON: a page opened straight from the disk may not fetch a file.
  writeFileSync(join(out, "icons.js"), `const ICONS = ${JSON.stringify(Object.fromEntries(names.map((name) => [name, renderToStaticMarkup(createElement(icons[name], { size: 20, "aria-hidden": true }))])))};\n`);
  console.log(`icons.js: ${names.join(", ")}`);
}
