import { afterEach, describe, expect, it, vi } from "vitest";
import type { SessionInfo } from "../../shared/types.ts";
import { bookStore } from "../offline/bookStore.ts";
import { createSessionCheck } from "./session.tsx";

const signedIn = (id: string): SessionInfo => ({
  mode: "profiles",
  session: { profile: { id, name: id, avatar: { preset: "owl-violet", photo: null }, badge: null, admin: false }, admin: false, impersonatedBy: null, expiresAt: "2999-01-01T00:00:00.000Z" },
});

/** A tab where ann reads, and a DeepRead where `server.reader` is signed in (null: it cannot be reached). */
function tab() {
  const server = { reader: "ann" as string | null, asked: 0 };
  vi.stubGlobal("fetch", async (path: string) => {
    if (path === "/api/session") server.asked += 1;
    if (server.reader === null) throw new TypeError("Failed to fetch");
    return new Response(JSON.stringify(path === "/api/session" ? signedIn(server.reader) : []));
  });
  const page = { info: signedIn("ann"), busy: false, reason: undefined as string | null | undefined, updates: 0, waiting: false };
  const check = createSessionCheck({
    info: () => page.info,
    busy: () => page.busy,
    update: (info) => {
      page.info = info;
      page.updates += 1;
    },
    change: (info, reason) => Object.assign(page, { info, reason }),
    waiting: (waiting) => Object.assign(page, { waiting }),
  });
  return { server, page, check };
}

const REFUSED = "A book could not be added. Someone else is signed in now.";

describe("asking who is signed in", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("should show the reader another tab signed in, and why it asked", async () => {
    const { server, page, check } = tab();
    server.reader = "bob";
    // The tab comes back into view at the same moment: whichever answer is first, the refusal is what is said.
    await Promise.all([check.ask(), check.ask(REFUSED), check.ask()]);
    expect(page).toMatchObject({ info: signedIn("bob"), reason: REFUSED });
  });

  it("should change nothing for the same reader, or when DeepRead cannot be reached", async () => {
    const { server, page, check } = tab();
    await check.ask();
    server.reader = null;
    // The tabs share the copy kept on the device, so with DeepRead stopped it can name the reader of another one.
    vi.spyOn(bookStore, "session").mockResolvedValue(signedIn("bob"));
    await check.ask(REFUSED);
    expect(server.asked).toBe(2);
    expect(page).toEqual({ info: signedIn("ann"), busy: false, reason: undefined, updates: 0, waiting: false });
  });

  it("should ask again when the answer to the page's first question comes late and is not the reader it shows", async () => {
    const { server, page, check } = tab();
    const ann = signedIn("ann");
    const renewed = { ...ann, session: { ...("session" in ann && ann.session!), expiresAt: "2999-02-02T00:00:00.000Z" } } as SessionInfo;
    check.late(renewed);
    expect([page.info, server.asked]).toEqual([renewed, 0]);
    check.late({ mode: "profiles", session: null });
    expect([page.info, server.asked]).toEqual([renewed, 1]);
    await vi.waitFor(() => expect(page.updates).toBe(2));
    expect(page).toMatchObject({ info: signedIn("ann"), reason: undefined });
  });

  it("should wait until an open book is left, and still say why", async () => {
    const { server, page, check } = tab();
    server.reader = "bob";
    page.busy = true;
    await check.ask(REFUSED);
    await check.ask();
    check.left();
    expect(page.info).toEqual(signedIn("ann"));
    page.busy = false;
    check.left();
    expect(page).toMatchObject({ info: signedIn("bob"), reason: REFUSED });
  });

  it("should say so in an open book until its reader is back, without asking again for each save refused there", async () => {
    const { server, page, check } = tab();
    const now = vi.spyOn(Date, "now");
    server.reader = "bob";
    page.busy = true;
    await check.ask(REFUSED);
    await check.ask(REFUSED);
    expect([page.waiting, server.asked]).toEqual([true, 1]);
    server.reader = "ann";
    now.mockReturnValue(Date.now() + 3000);
    await check.ask();
    expect(page).toMatchObject({ info: signedIn("ann"), waiting: false });
  });

  it("should drop what waited once this tab itself signs someone in", async () => {
    const { server, page, check } = tab();
    server.reader = "bob";
    page.busy = true;
    await check.ask();
    Object.assign(page, { info: signedIn("cat"), busy: false });
    check.left();
    expect(page.info).toEqual(signedIn("cat"));
  });

  it("should ask at most once every few seconds as the tab comes back into view", () => {
    vi.useFakeTimers();
    const { server, check } = tab();
    check.back();
    check.back();
    expect(server.asked).toBe(1);
    vi.advanceTimersByTime(3000);
    check.back();
    expect(server.asked).toBe(2);
  });
});
