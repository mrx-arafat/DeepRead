import { themeColor } from "./themeColor.ts";

// Loaded by index.html beside main.tsx, so prefs.ts (which sets the root's data-theme) stays as it is: this only watches.
const root = document.documentElement;
const dark = window.matchMedia("(prefers-color-scheme: dark)");

/** Keeps the page's one theme-color meta on the active theme. */
function sync(): void {
  const [meta, ...extra] = document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]');
  if (!meta) return;
  // index.html's two metas answer for the first paint by the device's scheme; from here on the reader's choice decides.
  for (const other of extra) other.remove();
  meta.removeAttribute("media");
  const content = themeColor(root.dataset.theme, dark.matches);
  if (meta.content !== content) meta.content = content;
}

sync();
new MutationObserver(sync).observe(root, { attributes: true, attributeFilter: ["data-theme"] });
dark.addEventListener("change", sync);
