/** Fetching a free classic. The only addresses DeepRead goes to are on these hosts, over https, redirects included. */
const HOSTS = new Set(["gutenberg.org", "www.gutenberg.org"]);
const MAX_HOPS = 3;
// The largest book in the catalog is under 3 MB.
const MAX_BYTES = 20 * 1024 * 1024;
const TIMEOUT_MS = 60_000;

export type FetchBook = (url: string) => Promise<Uint8Array<ArrayBuffer>>;

export function allowedAddress(url: URL): boolean {
  return url.protocol === "https:" && HOSTS.has(url.hostname) && !url.port && !url.username && !url.password;
}

export const epubAddress = (id: string): string => `https://www.gutenberg.org/ebooks/${id}.epub3.images`;

/** The EPUB at `address`. Throws when it leads off the allowed hosts or does not answer with a ZIP of a sensible size. */
export async function fetchBook(address: string, request: typeof fetch = fetch): Promise<Uint8Array<ArrayBuffer>> {
  const signal = AbortSignal.timeout(TIMEOUT_MS);
  let url = new URL(address);
  for (let hop = 0; hop <= MAX_HOPS; hop++) {
    if (!allowedAddress(url)) throw new Error(`refused address ${url.href}`);
    // Redirects are followed by hand, so each one is checked before anything is sent to it.
    const response = await request(url.href, { redirect: "manual", signal, headers: { "user-agent": "DeepRead/0.1 (reading app; one book per reader request)" } });
    const next = response.headers.get("location");
    if (response.status >= 300 && response.status < 400 && next) {
      await response.body?.cancel();
      url = new URL(next, url);
      continue;
    }
    if (!response.ok || !response.body) throw new Error(`${url.href} answered ${response.status}`);
    const chunks: Uint8Array[] = [];
    let size = 0;
    for await (const chunk of response.body) {
      size += chunk.byteLength;
      if (size > MAX_BYTES) throw new Error(`${url.href} is larger than expected`);
      chunks.push(chunk);
    }
    const bytes = new Uint8Array(Buffer.concat(chunks));
    if (bytes[0] !== 0x50 || bytes[1] !== 0x4b) throw new Error(`${url.href} did not answer with an EPUB`);
    return bytes;
  }
  throw new Error(`too many redirects from ${address}`);
}
