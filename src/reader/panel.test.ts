import { readdirSync, readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { aPanel, panelButton, panelOpen } from "./panel.ts";

/** As much of an element as a panel needs: attributes, what it holds, focus, and events. */
class Box extends EventTarget {
  attributes = new Map<string, string>();
  holds: Box[] = [];
  id: string;
  constructor(id = "") {
    super();
    this.id = id;
  }
  setAttribute = (name: string, value: string) => void this.attributes.set(name, value);
  removeAttribute = (name: string) => void this.attributes.delete(name);
  hasAttribute = (name: string) => this.attributes.has(name);
  contains = (other: unknown): boolean => other === this || this.holds.some((held) => held.contains(other));
  querySelector = () => this.holds[0] ?? null;
  closest = (selector: string) => (selector.includes(`"${this.attributes.get("popovertarget")}"`) ? this : null);
  matches = (): boolean => {
    throw new SyntaxError("':popover-open' is not a valid selector.");
  };
  focus = () => void (page.activeElement = this);
  blur = () => void (page.activeElement = page.body);
}

let page: EventTarget & { body: Box; activeElement: Box; getElementById: (id: string) => Box | null; querySelectorAll: () => Box[] };
let view: EventTarget;
let button: Box, close: Box, panel: Box, text: Box;

const send = (to: EventTarget, type: string, more: object = {}): Event => {
  const event = Object.assign(new Event(type, { cancelable: true }), more);
  Object.defineProperty(event, "target", { value: (more as { on?: Box }).on ?? to });
  to.dispatchEvent(event);
  return event;
};
const press = (on: Box) => ["pointerdown", "pointerup"].forEach((type) => send(page, type, { on }));
const click = (on: Box) => {
  const event = { currentTarget: on, preventDefault: vi.fn() };
  panelButton("aa").onClick(event as never);
  return event;
};

describe("a panel on Safari before iOS 17, which has no popovers", () => {
  const told: string[] = [];
  let gone: (() => void) | undefined;

  beforeEach(() => {
    [button, close, panel, text] = [new Box(), new Box(), new Box("aa"), new Box()];
    button.setAttribute("popovertarget", "aa");
    panel.holds = [close];
    const body = new Box();
    page = Object.assign(new EventTarget(), { body, activeElement: body, getElementById: (id: string) => (id === "aa" ? panel : null), querySelectorAll: () => [button] });
    view = new EventTarget();
    vi.stubGlobal("HTMLElement", class {});
    vi.stubGlobal("document", page);
    vi.stubGlobal("window", view);
    told.length = 0;
    panel.addEventListener("toggle", (event) => told.push((event as ToggleEvent).newState));
    gone = aPanel(panel as never) as () => void;
  });
  afterEach(() => {
    gone?.();
    vi.unstubAllGlobals();
  });

  it("should open from its button with the keyboard in it, and close from the button with the keyboard back there", () => {
    expect(click(button).preventDefault).toHaveBeenCalled();
    expect([panelOpen(panel as never), page.activeElement === close, button.attributes.get("aria-expanded")]).toEqual([true, true, "true"]);
    press(button);
    expect(panelOpen(panel as never)).toBe(true);
    click(button);
    expect([panelOpen(panel as never), page.activeElement === button, button.attributes.get("aria-expanded")]).toEqual([false, true, "false"]);
    expect(told).toEqual(["open", "closed"]);
  });

  it("should close by a press outside it, and stay for a press inside it or a scroll of the page behind", () => {
    click(button);
    press(close);
    send(page, "pointerdown", { on: text });
    send(page, "pointercancel", { on: text });
    send(page, "pointerup", { on: close });
    expect(panelOpen(panel as never)).toBe(true);
    press(text);
    expect(panelOpen(panel as never)).toBe(false);
  });

  it("should close by Escape, which goes no further", () => {
    click(button);
    const page2 = vi.fn();
    view.addEventListener("keydown", page2);
    send(view, "keydown", { key: "a" });
    send(view, "keydown", { key: "Escape" });
    send(view, "keydown", { key: "Escape" });
    expect(panelOpen(panel as never)).toBe(false);
    expect(page2.mock.calls.map(([event]) => (event as KeyboardEvent).key)).toEqual(["a", "Escape"]);
  });

  it("should close the panel that is open when another opens", () => {
    click(button);
    const other = new Box("voice");
    const otherGone = aPanel(other as never) as () => void;
    (other as unknown as HTMLElement).showPopover();
    expect([panelOpen(panel as never), panelOpen(other as never)]).toEqual([false, true]);
    otherGone();
  });
});

describe("a panel in a browser with popovers", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("should be left to the browser", () => {
    vi.stubGlobal("HTMLElement", class { showPopover() {} });
    const element = { matches: (selector: string) => selector === ":popover-open" };
    expect(aPanel(element as never)).toBeUndefined();
    expect(Object.keys(element)).toEqual(["matches"]);
    expect(panelOpen(element as never)).toBe(true);
    const event = { currentTarget: element, preventDefault: vi.fn() };
    panelButton("aa").onClick(event as never);
    expect(event.preventDefault).not.toHaveBeenCalled();
  });
});

describe("a popover anywhere in the app", () => {
  it("should be a panel, or nothing closes it before iOS 17 but its own button", () => {
    const files = readdirSync("src", { recursive: true, encoding: "utf8" }).filter((name) => name.endsWith(".tsx"));
    const count = (code: string, what: RegExp) => code.match(what)?.length ?? 0;
    const without = files.filter((name) => {
      const code = readFileSync(`src/${name}`, "utf8");
      return count(code, /\bpopover="/g) !== count(code, /\{aPanel\}|\baPanel\(/g);
    });
    expect(without).toEqual([]);
  });
});

describe("the styles of a panel", () => {
  // Safari 16.4 to 16.7 drops a whole rule for one name it does not know, unless the name stands in :is().
  it.each(["src/styles.css", "src/reader/phone.css"])("should not lose a rule of %s to :popover-open", (file) => {
    const css = readFileSync(file, "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
    const bare = css.split(/[{};]/).filter((part) => !part.includes("@supports") && part.replace(/:is\([^()]*\)/g, "").includes(":popover-open"));
    expect(bare.map((part) => part.trim())).toEqual([]);
  });

  it("should give the frames in the settings a colour where color-mix() is not known", () => {
    expect(/\.settings \{[^}]*--frame: ([^;]+);/.exec(readFileSync("src/styles.css", "utf8"))?.[1]).not.toContain("color-mix");
  });
});
