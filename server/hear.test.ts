// DeepRead's side of the hearing box, against a small stand-in for the box on this computer (no engine).
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { ClientRequest, createServer } from "node:http";
import type { IncomingMessage, Server, ServerResponse } from "node:http";
import type { AddressInfo, Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createHear, HearBusy, HearUnavailable, readHearConfig } from "./hear.ts";
import type { Hear } from "./hear.ts";

const TOKEN = "t".repeat(32);
const LOOK_MS = 20;

describe("the hearing box's client", () => {
  let server: Server | null = null;
  let hear: Hear | null = null;

  async function stopBox(): Promise<void> {
    const used = server;
    server = null;
    if (!used) return;
    used.closeAllConnections();
    await new Promise((resolve) => used.close(resolve));
  }
  afterEach(async () => {
    hear?.close();
    hear = null;
    await stopBox();
  });

  type Asked = { method?: string; url?: string; token?: string; body: Buffer };
  /** A box on `port` (a free one when 0) that gives each question to `answer`, with what it was asked. */
  async function startBox(answer: (asked: Asked, response: ServerResponse, request: IncomingMessage) => void, port = 0): Promise<number> {
    const box = createServer((request, response) => {
      const chunks: Buffer[] = [];
      request.on("data", (chunk: Buffer) => chunks.push(chunk));
      request.on("end", () => answer({ method: request.method, url: request.url, token: request.headers.authorization, body: Buffer.concat(chunks) }, response, request));
    });
    server = box;
    await new Promise<void>((resolve) => box.listen(port, "127.0.0.1", resolve));
    return (box.address() as AddressInfo).port;
  }
  /** A box that says it understands `languages`, and gives each phrase to `phrase`. */
  const boxThat = (languages: unknown, phrase: (asked: Asked, response: ServerResponse, request: IncomingMessage) => void = () => {}, port = 0): Promise<number> =>
    startBox((asked, response, request) => (asked.method === "GET" ? response.end(JSON.stringify({ languages })) : phrase(asked, response, request)), port);
  function client(port: number, says: (line: string) => void = () => {}): Hear {
    hear = createHear({ url: new URL(`http://127.0.0.1:${port}`), token: TOKEN }, { says, lookMs: LOOK_MS });
    return hear;
  }
  const sound = Uint8Array.from([1, 0, 0, 1]);
  const never = new AbortController().signal;

  it("should take a hearing box only at an address and with a token that keep readers' voices safe", async () => {
    const folder = await mkdtemp(join(tmpdir(), "deepread-hear-test-"));
    try {
      const file = join(folder, "cert.pem");
      await writeFile(file, "a certificate");
      expect(readHearConfig({})).toBeNull();
      expect(readHearConfig({ DEEPREAD_HEAR_URL: " https://203.0.113.7:8444 ", DEEPREAD_HEAR_TOKEN: TOKEN, DEEPREAD_HEAR_CERT: file })).toEqual({ url: new URL("https://203.0.113.7:8444"), token: TOKEN, certificate: "a certificate" });
      expect(readHearConfig({ DEEPREAD_HEAR_URL: "http://127.0.0.1:8444", DEEPREAD_HEAR_TOKEN: TOKEN })).toEqual({ url: new URL("http://127.0.0.1:8444"), token: TOKEN });
      expect(() => readHearConfig({ DEEPREAD_HEAR_URL: "http://203.0.113.7:8444", DEEPREAD_HEAR_TOKEN: TOKEN })).toThrow(/must start with https:\/\//);
      expect(() => readHearConfig({ DEEPREAD_HEAR_URL: "the hearing box", DEEPREAD_HEAR_TOKEN: TOKEN })).toThrow(/not a web address/);
      expect(() => readHearConfig({ DEEPREAD_HEAR_URL: "https://203.0.113.7:8444", DEEPREAD_HEAR_TOKEN: "short" })).toThrow(/32 characters or more/);
      expect(() => readHearConfig({ DEEPREAD_HEAR_URL: "https://203.0.113.7:8444", DEEPREAD_HEAR_TOKEN: TOKEN, DEEPREAD_HEAR_CERT: join(folder, "none.pem") })).toThrow();
    } finally {
      await rm(folder, { recursive: true });
    }
  });

  it("should follow a box that comes later, changes what it understands, refuses the token and goes, and tell the log once each time", async () => {
    // A port that nothing listens on yet.
    const port = await startBox(() => {});
    await stopBox();
    const said: string[] = [];
    const box = client(port, (line) => said.push(line));
    expect(box.languages()).toEqual([]);
    await vi.waitFor(() => expect(said).toHaveLength(1));
    expect(said[0]).toContain("gives no answer: it could not be reached (ECONNREFUSED)");

    // The box comes: languages DeepRead does not have, and one named twice, are left out.
    let languages: unknown = ["en", "ru", "bn", "en"];
    let refuses = false;
    const tokens = new Set<string | undefined>();
    await startBox((asked, response) => {
      tokens.add(asked.token);
      if (refuses) response.writeHead(401).end("{}");
      else response.end(JSON.stringify({ languages }));
    }, port);
    await vi.waitFor(() => expect(box.languages()).toEqual(["en", "bn"]));
    languages = ["bn"];
    await vi.waitFor(() => expect(box.languages()).toEqual(["bn"]));
    refuses = true;
    await vi.waitFor(() => expect(box.languages()).toEqual([]));
    await stopBox();
    await vi.waitFor(() => expect(said).toHaveLength(5));

    expect([...tokens]).toEqual([`Bearer ${TOKEN}`]);
    expect(said.slice(1).map((line) => line.replace(`http://127.0.0.1:${port}`, "the address"))).toEqual([
      "The hearing box at the address understands en, bn.",
      "The hearing box at the address understands bn.",
      "The hearing box at the address gives no answer: it refuses DEEPREAD_HEAR_TOKEN, which must be the box's HEAR_TOKEN. Readers are not offered to speak until it does.",
      "The hearing box at the address gives no answer: it could not be reached (ECONNREFUSED). Readers are not offered to speak until it does.",
    ]);
  });

  it("should send a phrase with the token and answer its words, and tell a busy box from one that failed without repeating what it said", async () => {
    const asked: Asked[] = [];
    let answer: [number, string] = [200, JSON.stringify({ text: " Why does he go to the woods? " })];
    const box = client(await boxThat(["en", "bn"], (one, response) => (asked.push(one), response.writeHead(answer[0]).end(answer[1]))));

    expect(await box.phrase("bn", sound, never)).toBe("Why does he go to the woods?");
    expect(asked).toEqual([{ method: "POST", url: "/hear?lang=bn", token: `Bearer ${TOKEN}`, body: Buffer.from(sound) }]);

    answer = [503, '{"error":"busy"}'];
    await expect(box.phrase("en", sound, never)).rejects.toThrow(HearBusy);
    // Whatever a box answers with, it is not for the log: it may hold what the reader said.
    answer = [500, "could not hear: the reader's own words"];
    const failed: unknown = await box.phrase("en", sound, never).catch((error: unknown) => error);
    expect(failed).toBeInstanceOf(HearUnavailable);
    expect(failed).not.toBeInstanceOf(HearBusy);
    expect((failed as Error).message).toBe("it answered 500");
    answer = [200, "the reader's own words, not as JSON"];
    await expect(box.phrase("en", sound, never)).rejects.toThrow(new HearUnavailable("its answer was not understood"));
  });

  it("should close the connection when the reader stops waiting, so the box never begins the phrase", async () => {
    let left = false;
    const phrases: string[] = [];
    const box = client(await boxThat(["en"], (asked, _response, request) => (phrases.push(asked.url ?? ""), request.socket.once("close", () => (left = true)))));
    const reader = new AbortController();

    const words = box.phrase("en", sound, reader.signal);
    await vi.waitFor(() => expect(phrases).toEqual(["/hear?lang=en"]));
    reader.abort(new Error("the reader left"));
    await expect(words).rejects.toThrow("the reader left");
    await vi.waitFor(() => expect(left).toBe(true));
  });

  it("should take the offer back as soon as a phrase finds the box gone", async () => {
    const port = await boxThat(["en"]);
    // It asks so seldom here that only the phrase can have told it.
    hear = createHear({ url: new URL(`http://127.0.0.1:${port}`), token: TOKEN }, { says: () => {}, lookMs: 60_000 });
    const box = hear;
    await vi.waitFor(() => expect(box.languages()).toEqual(["en"]));
    await stopBox();

    await expect(box.phrase("en", sound, never)).rejects.toThrow(new HearUnavailable("it could not be reached (ECONNREFUSED)"));
    await vi.waitFor(() => expect(box.languages()).toEqual([]));
  });

  it("should ask again on a new connection when the box closed the kept one just as a phrase was sent on it", async () => {
    // Like a box that let the idle connection go: the second phrase on the same connection finds it closed.
    const sentOn = new Map<Socket, number>();
    let phrases = 0;
    const port = await startBox((asked, response, request) => {
      if (asked.method === "GET") return void response.end('{"languages":["en"]}');
      phrases++;
      const count = (sentOn.get(request.socket) ?? 0) + 1;
      sentOn.set(request.socket, count);
      if (count === 2) request.socket.destroy();
      else response.end('{"text":"words"}');
    });
    hear = createHear({ url: new URL(`http://127.0.0.1:${port}`), token: TOKEN }, { says: () => {}, lookMs: 60_000 });

    expect(await hear.phrase("en", sound, never)).toBe("words");
    expect(await hear.phrase("en", sound, never)).toBe("words");
    expect(phrases).toBe(3);

    // A long phrase is many writes, and one of them may be what finds the connection closed: then the failure is EPIPE.
    const end = ClientRequest.prototype.end;
    const failing = vi.spyOn(ClientRequest.prototype, "end").mockImplementationOnce(function (this: ClientRequest, ...given: unknown[]) {
      this.once("socket", (socket) => socket.destroy(Object.assign(new Error("write EPIPE"), { code: "EPIPE" })));
      return Reflect.apply(end, this, given) as ClientRequest;
    });
    try {
      expect(await hear.phrase("en", sound, never)).toBe("words");
      expect(phrases).toBe(4);
    } finally {
      failing.mockRestore();
    }
  });
});
