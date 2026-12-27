// The passages the reader connected, as this page knows them (keptList.ts).
import { applyConnectionChange, samePair } from "../../shared/connections.ts";
import type { ConnectionChange } from "../../shared/connections.ts";
import type { Connection } from "../../shared/types.ts";
import { api } from "../api.ts";
import { createKeptList } from "../keptList.ts";

const connections = createKeptList<Connection, ConnectionChange>({
  load: () => api.getConnections(),
  save: (change) => api.changeConnection(change),
  apply: applyConnectionChange,
  put: (connection) => ({ kind: "put", connection }),
  remove: (id) => ({ kind: "remove", id }),
  target: (change) => (change.kind === "put" ? change.connection : change.id),
  same: samePair,
  loadFailed: "Your connections could not be loaded.",
});

export const {
  load: loadConnections,
  change: changeConnections,
  forget: forgetConnections,
  useKept: useKeptConnections,
  useFresh: useConnections,
} = connections;
