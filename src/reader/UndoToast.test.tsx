import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { UndoToast } from "./UndoToast.tsx";

// A small stand-in for React's hooks, so the toast's timer and its pause under the pointer can be driven by hand.
const hooks = vi.hoisted(() => ({
  refs: [] as Array<{ current: unknown }>,
  states: [] as unknown[],
  effects: [] as Array<{ dependencies?: unknown[]; cleanup?: void | (() => void) }>,
  refAt: 0,
  stateAt: 0,
  effectAt: 0,
  pending: [] as Array<() => void>,
}));
vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  useRef: (initial: unknown) => hooks.refs[hooks.refAt++] ?? (hooks.refs[hooks.refAt - 1] = { current: initial }),
  useState: (initial: unknown) => {
    const index = hooks.stateAt++;
    if (!(index in hooks.states)) hooks.states[index] = initial;
    return [hooks.states[index], (value: unknown) => { hooks.states[index] = value; }];
  },
  useEffect: (effect: () => void | (() => void), dependencies: unknown[]) => {
    const index = hooks.effectAt++;
    const previous = hooks.effects[index];
    if (previous && dependencies.every((value, at) => Object.is(value, previous.dependencies?.[at]))) return;
    hooks.pending.push(() => {
      previous?.cleanup?.();
      hooks.effects[index] = { dependencies, cleanup: effect() };
    });
    hooks.effects[index] = { ...previous, dependencies };
  },
}));

type Props = Parameters<typeof UndoToast>[0];
const props = (extra: Partial<Props> = {}): Props => ({ message: "Note removed", autoFocus: false, onUndo: () => {}, onTimeout: () => {}, ...extra });

/** Draws the toast and starts the effects that need it, as React does after a render. */
function show(given: Props): ReactElement<{ onPointerEnter(): void; onPointerLeave(): void; onFocus(): void; onBlur(): void; children: ReactElement<{ onClick(): void }>[] }> {
  hooks.refAt = hooks.stateAt = hooks.effectAt = 0;
  const tree = UndoToast(given) as ReturnType<typeof show>;
  for (const run of hooks.pending.splice(0)) run();
  return tree;
}

describe("UndoToast", () => {
  beforeEach(() => {
    hooks.refs = [];
    hooks.states = [];
    hooks.effects = [];
    vi.useFakeTimers();
  });
  afterEach(() => vi.useRealTimers());

  it("should say what was done and offer Undo as a button", () => {
    const html = renderToStaticMarkup(<UndoToast {...props({ message: "Highlight removed" })} />);
    expect(html).toContain("Highlight removed");
    expect(html).toMatch(/<button[^>]*type="button"[^>]*>Undo<\/button>/);
    // The live region is the page's: the toast sits inside it so the message is announced when it appears.
    expect(html).not.toContain("aria-live");
    expect(html).not.toContain("role=");
  });

  it("should undo when Undo is pressed, without timing out", () => {
    const onUndo = vi.fn();
    const onTimeout = vi.fn();
    const tree = show(props({ onUndo, onTimeout }));
    tree.props.children[1]!.props.onClick();
    expect(onUndo).toHaveBeenCalledTimes(1);
    expect(onTimeout).not.toHaveBeenCalled();
  });

  it("should go away on its own after its time, and not before", () => {
    const onTimeout = vi.fn();
    show(props({ onTimeout }));
    vi.advanceTimersByTime(7_900);
    expect(onTimeout).not.toHaveBeenCalled();
    vi.advanceTimersByTime(200);
    expect(onTimeout).toHaveBeenCalledTimes(1);
  });

  it("should wait while the pointer is on it, then start its time again once it leaves", () => {
    const onTimeout = vi.fn();
    const toast = props({ onTimeout });
    show(toast).props.onPointerEnter();
    show(toast);
    vi.advanceTimersByTime(60_000);
    expect(onTimeout).not.toHaveBeenCalled();

    show(toast).props.onPointerLeave();
    show(toast);
    vi.advanceTimersByTime(7_900);
    expect(onTimeout).not.toHaveBeenCalled();
    vi.advanceTimersByTime(200);
    expect(onTimeout).toHaveBeenCalledTimes(1);
  });

  it("should wait while keyboard focus is inside it", () => {
    const onTimeout = vi.fn();
    const toast = props({ onTimeout });
    show(toast).props.onFocus();
    show(toast);
    vi.advanceTimersByTime(60_000);
    expect(onTimeout).not.toHaveBeenCalled();
  });

  it("should put focus on Undo only when asked to, as the reader's own button is gone", () => {
    const focus = vi.fn();
    hooks.refs[0] = { current: { focus } };
    show(props({ autoFocus: false }));
    expect(focus).not.toHaveBeenCalled();

    hooks.effects = [];
    show(props({ autoFocus: true }));
    expect(focus).toHaveBeenCalledTimes(1);
  });
});
