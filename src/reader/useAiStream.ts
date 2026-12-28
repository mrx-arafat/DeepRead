import { useEffect, useState } from "react";
import { streamText } from "../api.ts";

export type Streamed<T> = {
  value: T;
  status: "idle" | "loading" | "done" | "error";
  error: string | null;
  retry: () => void;
};

/** Sends `body` and gives the answer as it grows, then whole. */
type Send<B, T> = (body: B, onSoFar: (value: T) => void, signal: AbortSignal) => Promise<T>;

/**
 * Runs one streaming AI request and keeps its growing answer. Aborts when the caller goes away. `send` and `empty` must be
 * the same from one render to the next.
 */
export function useStreamed<B, T>(send: Send<B, T>, body: B, empty: T, enabled = true): Streamed<T> {
  const key = JSON.stringify(body);
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<Omit<Streamed<T>, "retry">>({ value: empty, status: "idle", error: null });

  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    setState({ value: empty, status: "loading", error: null });
    send(JSON.parse(key) as B, (value) => setState({ value, status: "loading", error: null }), controller.signal)
      .then((value) => setState({ value, status: "done", error: null }))
      .catch((err: unknown) => {
        if (controller.signal.aborted) return;
        const message = err instanceof Error ? err.message : "The explanation could not be loaded.";
        setState((prev) => ({ value: prev.value, status: "error", error: message }));
      });
    return () => controller.abort();
  }, [send, key, empty, enabled, attempt]);

  return { ...state, retry: () => setAttempt((n) => n + 1) };
}

export type AiStream = Omit<Streamed<string>, "value"> & { text: string };

type TextRequest = { path: string; body: unknown };
const sendText: Send<TextRequest, string> = ({ path, body }, onSoFar, signal) => streamText(path, body, onSoFar, signal);

/** The same for an answer that is plain text. */
export function useAiStream(path: string, body: unknown, enabled = true): AiStream {
  const { value, ...rest } = useStreamed(sendText, { path, body }, "", enabled);
  return { text: value, ...rest };
}
