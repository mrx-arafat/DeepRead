// The passages the reader connected, as this page knows them (keptList.ts).
import { applyConnectionChange, samePair } from "../../shared/connections.ts";
import type { ConnectionChange } from "../../shared/connections.ts";
import type { Connection } from "../../shared/types.ts";
import { api } from "../api.ts";
import { createKeptList, KEEP_OPEN, waitsFor } from "../keptList.ts";
import type { Kept } from "../keptList.ts";

/** `done`, what was just done with a connection, and where the change is while DeepRead does not have it, in the words the notes use. */
export function heldSaid({ waiting, why, durable }: Pick<Kept<Connection, ConnectionChange>, "waiting" | "why" | "durable">, id: string, done = ""): string {
  const held = !waiting.has(id) ? "" : durable ? "Kept in this browser until DeepRead can save." : KEEP_OPEN;
  return [done, held && why === "sign-in" && waitsFor(why), held].filter(Boolean).join(" ");
}

const connections = createKeptList<Connection, ConnectionChange>({
  name: "Connections",
  load: (reader) => api.getConnections(reader),
  save: (change, reader) => api.changeConnection(change, reader),
  apply: applyConnectionChange,
  target: (change) => (change.kind === "put" ? change.connection : change.id),
  same: samePair,
  written: {
    in: ({ why }) => why ?? "",
    overtaken: (change, now) =>
      now === null
        ? "This connection was removed on another device, so your thought was not saved."
        : change.kind === "remove"
          ? "You removed this connection, but its thought was rewritten on another device. It was kept."
          : "The thought here was also written on another device, and that one was kept. Yours was not saved.",
  },
  loadFailed: "Your connections could not be loaded.",
});

export const {
  read: readConnections,
  load: loadConnections,
  change: changeConnections,
  dismiss: dismissConnections,
  forget: forgetConnections,
  useKept: useKeptConnections,
  useFresh: useConnections,
} = connections;
