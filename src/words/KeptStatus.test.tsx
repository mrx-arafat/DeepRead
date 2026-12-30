import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { KeptStatus } from "./KeptStatus.tsx";

const status = (error: string | null) =>
  renderToStaticMarkup(<KeptStatus kept={{ list: ["waits"], error, waiting: new Set(["waits"]), durable: true, unsent: [] }} onRetry={() => {}} onDismiss={() => {}} about={() => ({ title: "" })} />);

it("should say that only what waits is shown while the list itself is not known, and not once it is", () => {
  const said = "The rest cannot be shown until DeepRead is reachable.";
  expect([status("DeepRead is not reachable."), status(null)].map((html) => html.includes(said))).toEqual([true, false]);
});
