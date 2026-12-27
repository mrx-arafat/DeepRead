import { useCallback, useMemo, useState } from "react";
import type { Connection } from "../../shared/types.ts";
import { changeConnections } from "./connectionsStore.ts";

export type Removed = { connection: Connection; byKeyboard: boolean };

export type ConnectionChanges = {
  /** Makes one. Resolves to why DeepRead did not take it, for the window it was made in to say; null once it is saved. */
  make: (connection: Connection) => Promise<string | null>;
  /** Changes the thought. False when DeepRead did not take it; `failed` then says why. */
  rewrite: (connection: Connection, why: string) => Promise<boolean>;
  remove: (connection: Connection, byKeyboard: boolean) => void;
  removed: Removed | null;
  undo: () => void;
  forgetRemoved: () => void;
  failed: string | null;
  clearFailed: () => void;
};

/** Changing connections wherever they are shown: at once, with Undo for a removal, and why when it could not be. */
export function useConnectionChanges(reader: string): ConnectionChanges {
  const [removed, setRemoved] = useState<Removed | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  // The same functions while the reader is the same: the card beside the text is drawn again only when it changed.
  const changes = useMemo(() => {
    const why = (reason: unknown): string => (reason instanceof Error ? reason.message : "That could not be saved. Please try again.");
    const make = (connection: Connection): Promise<string | null> => changeConnections(reader, { kind: "put", connection }).then(() => null, why);
    const put = async (connection: Connection): Promise<boolean> => {
      setFailed(null);
      const failure = await make(connection);
      setFailed(failure);
      return failure === null;
    };
    return {
      make,
      put,
      rewrite: ({ why: _old, ...connection }: Connection, thought: string): Promise<boolean> => put({ ...connection, ...(thought && { why: thought }) }),
      remove: (connection: Connection, byKeyboard: boolean): void => {
        setFailed(null);
        setRemoved({ connection, byKeyboard });
        void changeConnections(reader, { kind: "remove", id: connection.id }).catch((reason: unknown) => {
          setRemoved(null);
          setFailed(why(reason));
        });
      },
    };
  }, [reader]);

  const { put, ...given } = changes;
  return {
    ...given,
    removed,
    undo: () => {
      if (!removed) return;
      setRemoved(null);
      void put(removed.connection);
    },
    forgetRemoved: useCallback(() => setRemoved(null), []),
    failed,
    clearFailed: useCallback(() => setFailed(null), []),
  };
}
