import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import type { HeldFor } from "../keptList.ts";
import { KeptStatus } from "./KeptStatus.tsx";

const status = (error: string | null, why: HeldFor = "connection") =>
  renderToStaticMarkup(<KeptStatus kept={{ list: ["waits"], error, waiting: new Set(["waits"]), why, durable: true, unsent: [] }} onRetry={() => {}} onDismiss={() => {}} about={() => ({ title: "" })} />);

it("should say that only what waits is shown while the list itself is not known, and not once it is", () => {
  const said = "The rest cannot be shown until DeepRead is reachable.";
  expect([status("DeepRead is not reachable."), status(null)].map((html) => html.includes(said))).toEqual([true, false]);
});

it("should say what a change waits for", () => {
  const reasons = ["Waiting for connection", "Waiting until you are signed in again", "1 word is waiting for a translation"];
  const said = (["connection", "sign-in", "later"] as const).map((why) => reasons.filter((reason) => status(null, why).includes(reason)));
  expect(said).toEqual(reasons.map((reason) => [reason]));
});
