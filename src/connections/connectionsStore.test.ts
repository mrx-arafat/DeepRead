import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { applyConnectionChange } from "../../shared/connections.ts";
import type { ConnectionChange } from "../../shared/connections.ts";
import type { ConnectedPassage, Connection } from "../../shared/types.ts";
import { api, ApiFailure } from "../api.ts";
import { changeConnections, forgetConnections, heldSaid, loadConnections, readConnections } from "./connectionsStore.ts";

vi.mock("../api.ts", async (original) => ({ ...(await original<typeof import("../api.ts")>()), api: { getConnections: vi.fn(), changeConnection: vi.fn() } }));

const end = (bookId: string): ConnectedPassage => ({ bookId, bookTitle: bookId, chapterId: "c1", chapterTitle: "One", blockId: "p1", offset: 0, quote: "a line" });
const made = (why: string, id = "k1"): Connection => ({ id, ends: [end("walden"), end("prophet")], ...(why && { why }), madeAt: "2026-12-27T00:00:00.000Z" });
const put = (why: string, id?: string): ConnectionChange => ({ kind: "put", connection: made(why, id) });
const thoughts = () => readConnections("me").list?.map(({ why }) => why);
const unsent = () => readConnections("me").unsent.map(({ change }) => change);

/** DeepRead with its list; `reachable` false: nothing arrives. */
const server = { list: [] as Connection[], reachable: true };
const reach = () => {
  if (!server.reachable) throw new ApiFailure("unreachable", "You are offline.", 0);
};

describe("a connection changed offline, and on another device meanwhile", () => {
  beforeEach(async () => {
    // Every change in the one millisecond: they are still told apart.
    vi.spyOn(Date, "now").mockReturnValue(1);
    const stored = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      get length() {
        return stored.size;
      },
      key: (at: number) => [...stored.keys()][at] ?? null,
      getItem: (key: string) => stored.get(key) ?? null,
      setItem: (key: string, value: string) => void stored.set(key, value),
      removeItem: (key: string) => void stored.delete(key),
    });
    vi.mocked(api.getConnections).mockImplementation(async () => (reach(), server.list));
    vi.mocked(api.changeConnection).mockImplementation(async (change) => {
      reach();
      server.list = applyConnectionChange(server.list, change);
    });
    forgetConnections();
    server.reachable = true;
    server.list = [made("first")];
    await loadConnections("me");
    server.reachable = false;
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  const back = async (): Promise<void> => {
    server.reachable = true;
    await loadConnections("me");
  };

  it("should send my rewritten thought when nobody else touched it, also after an answer that was lost", async () => {
    await changeConnections("me", put("second"));
    // It had arrived after all, and I wrote it again before DeepRead could be reached.
    server.list = [made("second")];
    await changeConnections("me", put("third"));
    await back();
    expect([server.list, unsent(), readConnections("me").waiting.size]).toEqual([[made("third")], [], 0]);
  });

  it("should keep a thought rewritten elsewhere, and hand me back mine", async () => {
    await changeConnections("me", put("mine"));
    server.list = [made("theirs")];
    await back();
    expect([server.list, thoughts(), unsent()]).toEqual([[made("theirs")], ["theirs"], [put("mine")]]);
  });

  it("should keep the thought of the same two passages connected elsewhere, and hand me back mine", async () => {
    server.list = [];
    await changeConnections("me", { kind: "remove", id: "k1" });
    await changeConnections("me", put("mine", "k2"));
    server.list = [made("theirs", "k3")];
    await back();
    expect([server.list, unsent()]).toEqual([[made("theirs", "k3")], [put("mine", "k2")]]);
  });

  it("should say where a change waits, also when this browser stores nothing, until DeepRead has it", async () => {
    const said = () => heldSaid(readConnections("me"), "k1", "Connected.");
    await changeConnections("me", put("mine"));
    expect(said()).toBe("Connected. Kept in this browser until DeepRead can save.");
    vi.spyOn(localStorage, "setItem").mockImplementation(() => {
      throw new DOMException("full", "QuotaExceededError");
    });
    await changeConnections("me", put("mine, again"));
    expect(said()).toBe("Connected. Keep this page open. Closing it may lose unsaved changes.");
    await back();
    expect([said(), thoughts()]).toEqual(["Connected.", ["mine, again"]]);
  });

  it("should leave the rest waiting when its reader signs out while they are being sent", async () => {
    const other: Connection = { ...made("other", "k2"), ends: [end("walden"), end("emma")] };
    server.list = [made("first"), other];
    server.reachable = true;
    await loadConnections("me");
    server.reachable = false;
    await changeConnections("me", put("mine"));
    await changeConnections("me", { kind: "put", connection: { ...other, why: "other, again" } });
    vi.mocked(api.changeConnection).mockImplementationOnce(async (change) => {
      server.list = applyConnectionChange(server.list, change);
      forgetConnections();
    });
    server.reachable = true;
    await loadConnections("me");
    expect([unsent(), [...readConnections("me").waiting]]).toEqual([[], ["k2"]]);
    expect(heldSaid(readConnections("me"), "k2")).toBe("Waiting until you are signed in again. Kept in this browser until DeepRead can save.");
    await loadConnections("me");
    expect([thoughts(), unsent()]).toEqual([["mine", "other, again"], []]);
  });

  it("should not bring back a connection removed elsewhere, nor remove one rewritten there", async () => {
    await changeConnections("me", put("mine"));
    server.list = [];
    await back();
    expect([server.list, unsent()]).toEqual([[], [put("mine")]]);

    await changeConnections("me", put("fourth", "k4"));
    server.reachable = false;
    await changeConnections("me", { kind: "remove", id: "k4" });
    server.list = [made("theirs", "k4")];
    await back();
    expect([server.list, thoughts()]).toEqual([[made("theirs", "k4")], ["theirs"]]);
  });
});
