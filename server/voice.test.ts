import { createServer, type Server } from "node:http";
import { createServer as createTcpServer } from "node:net";
import type { AddressInfo, Socket } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { createVoice, makingMs, VoiceUnavailable, VoiceUnreachable } from "./voice.ts";

const TOKEN = "t".repeat(32);

describe("the voice box's client", () => {
  let server: Server | null = null;

  afterEach(async () => {
    const used = server;
    server = null;
    if (!used) return;
    used.closeAllConnections();
    await new Promise((resolve) => used.close(resolve));
  });

  it("should ask again on a new connection when the box closed the kept one just as a sentence was sent on it", async () => {
    // Like a box that let the idle connection go: the second sentence on the same connection finds it closed.
    const sentOn = new Map<Socket, number>();
    const asked: string[] = [];
    server = createServer((request, response) => {
      const count = (sentOn.get(request.socket) ?? 0) + 1;
      sentOn.set(request.socket, count);
      let body = "";
      request.on("data", (chunk: Buffer) => (body += chunk.toString()));
      request.on("end", () => {
        asked.push((JSON.parse(body) as { text: string }).text);
        if (count === 2) request.socket.destroy();
        // The first answer is from a box that says how it makes its clips and how many at once; the answer on the new
        // connection is not.
        else response.writeHead(200, asked.length === 1 ? { "x-voice-make": "7", "x-voice-places": "2" } : {}).end(Buffer.from("mp3"));
      });
    });
    await new Promise<void>((resolve) => server?.listen(0, "127.0.0.1", resolve));
    const { port } = server.address() as AddressInfo;
    const voice = createVoice({ url: new URL(`http://127.0.0.1:${port}`), token: TOKEN });

    expect(await voice.clip("The first sentence.", 1)).toEqual({ mp3: Buffer.from("mp3"), make: "7", places: 2 });
    // A box from before clips were named by their make: it made the first, one sentence at a time.
    expect(await voice.clip("The second sentence.", 1)).toEqual({ mp3: Buffer.from("mp3"), make: "1", places: 1 });
    expect(asked).toEqual(["The first sentence.", "The second sentence.", "The second sentence."]);
    expect(sentOn.size).toBe(2);
  });

  it("should notice at once that the box is gone, though the connection kept from an earlier sentence still looks open", async () => {
    // A box that answers one sentence and then goes without a word, as one whose machine was switched off: the
    // connection it had stays open on this side and says nothing, and no new one is taken.
    const open = new Set<Socket>();
    const box = createTcpServer((socket) => {
      open.add(socket);
      let answered = false;
      socket.on("data", (chunk: Buffer) => {
        if (answered || !chunk.toString().endsWith("}")) return;
        answered = true;
        socket.write("HTTP/1.1 200 OK\r\ncontent-length: 3\r\nx-voice-make: 2\r\n\r\nmp3");
      });
    });
    await new Promise<void>((resolve) => box.listen(0, "127.0.0.1", resolve));
    const { port } = box.address() as AddressInfo;
    const voice = createVoice({ url: new URL(`http://127.0.0.1:${port}`), token: TOKEN });
    try {
      expect((await voice.clip("The first sentence.", 1)).mp3).toEqual(Buffer.from("mp3"));
      box.close();

      const began = Date.now();
      await expect(voice.clip("The second sentence.", 1)).rejects.toBeInstanceOf(VoiceUnreachable);
      // Not the time a sentence may take to make, which is many seconds.
      expect(Date.now() - began).toBeLessThan(2_000);
    } finally {
      for (const socket of open) socket.destroy();
    }
  });

  it("should tell a box that says no to a sentence from one that cannot be reached", async () => {
    server = createServer((request, response) => {
      request.resume();
      request.on("end", () => response.writeHead(503).end('{"error":"busy"}'));
    });
    await new Promise<void>((resolve) => server?.listen(0, "127.0.0.1", resolve));
    const { port } = server.address() as AddressInfo;

    const refused = await createVoice({ url: new URL(`http://127.0.0.1:${port}`), token: TOKEN }).clip("A sentence.", 1).catch((error: unknown) => error);
    expect(refused).toBeInstanceOf(VoiceUnavailable);
    expect(refused).not.toBeInstanceOf(VoiceUnreachable);
  });

  it("should give a sentence the time a busy box takes to make it, and a short one not much more", () => {
    // Letters, and the seconds the voice box took for them at speed 1 on a busy day (30 Dec 2026).
    const measured = [[52, 4.5], [101, 6.6], [148, 7.9], [210, 12.8], [299, 12.3]] as const;
    for (const [letters, seconds] of measured) expect(makingMs(letters, 1)).toBeGreaterThanOrEqual(2 * seconds * 1000);
    // A box that is there and hangs is given up while the reader still waits for that sentence.
    expect(makingMs(52, 1)).toBeLessThanOrEqual(30_000);
    // Read at half the speed, a sentence is twice as long to make.
    expect(makingMs(1200, 0.5) - makingMs(0, 0.5)).toBe(2 * (makingMs(1200, 1) - makingMs(0, 1)));
  });
});
