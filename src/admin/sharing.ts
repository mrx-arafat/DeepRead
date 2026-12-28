import { reachedModels } from "../../shared/apiReach.ts";
import { plainModelName } from "../../shared/modelMakers.ts";
import { AI_PROVIDERS, isAiProviderId } from "../../shared/types.ts";
import type { AdminProfile, AiProviderId, ApiServiceView, OpenRouterAdminView } from "../../shared/types.ts";

/** The services as the admin page has them, with the usual model as "service:model". */
export type ServicesView = { services: ApiServiceView[]; usual: string | null };

/** "Mina", "Mina and Rafi", "Mina, Rafi and Sam". */
export function listed(names: readonly string[]): string {
  return names.length < 2 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

/** The names of the models a set of services gives a reader: the one that answers them first, then the others they may pick in Ask. */
export function modelsFrom({ services, usual }: ServicesView, shared: readonly string[]): { answers: string | null; others: string[] } {
  const reached = reachedModels(services, usual, shared);
  return { answers: reached.usual?.model.name ?? null, others: reached.models.filter((one) => one.id !== reached.usual?.id).map((one) => one.model.name) };
}

/**
 * What a reader gets, in a sentence or two: who answers them, and what else they may pick in Ask. `installed` are the
 * helpers that work on this server. As on the server (pickFor in ai.ts), the one they picked answers while it can, else
 * Claude Code, Codex and the API services, in that order.
 */
export function getsText(view: ServicesView, reader: Pick<AdminProfile, "ai" | "aiServices" | "aiChoice" | "aiTranslation">, installed: readonly AiProviderId[]): string {
  if (reader.ai.length === 0) return reader.aiTranslation ? "Chapter translation only." : "No AI yet.";
  const { answers, others } = modelsFrom(view, reader.aiServices);
  const able = Object.keys(AI_PROVIDERS)
    .filter(isAiProviderId)
    .filter((id) => (id === "openrouter" ? answers !== null : reader.ai.includes(id) && installed.includes(id)));
  const first = reader.aiChoice && able.includes(reader.aiChoice) ? reader.aiChoice : able[0];
  if (!first) return "What they have cannot answer right now.";
  const [who, also] = first === "openrouter" ? [answers, others] : [AI_PROVIDERS[first], answers === null ? [] : [answers, ...others]];
  return `${who} answers.${also.length > 0 ? ` In Ask: also ${listed(also)}.` : ""}`;
}

/** What a reader's requests went to today, the most used model first: "8 on Claude Opus 5, 4 on Claude Haiku 4.5". Empty while that is not known. */
export function modelsUsedText({ services, modelsToday }: Pick<OpenRouterAdminView, "services" | "modelsToday">, reader: string): string {
  const used = Object.entries(modelsToday[reader] ?? {})
    .sort(([, a], [, b]) => b - a)
    .map(([id, count]) => {
      const colon = id.indexOf(":");
      const [serviceId, model] = [id.slice(0, colon), id.slice(colon + 1)];
      const service = services.find((one) => one.id === serviceId);
      return { count, service: service?.name, name: service?.models.find((one) => one.id === model)?.name ?? plainModelName(model) };
    });
  // The same model at two services costs differently, so there each says which it was.
  const twice = (name: string): boolean => used.filter((one) => one.name === name).length > 1;
  return used.map(({ count, name, service }) => `${count} on ${name}${service && twice(name) ? ` (${service})` : ""}`).join(", ");
}

/** Who has a daily limit of their own, for the line about everyone's: "Mina (10) and Sam (no limit) have their own." Empty for nobody. */
export function ownLimitsText(readers: readonly Pick<AdminProfile, "name" | "aiDailyLimit">[]): string {
  const own = readers.filter((reader) => reader.aiDailyLimit !== undefined);
  if (own.length === 0) return "";
  const who = own.length > 3 ? `${own.length} readers` : listed(own.map(({ name, aiDailyLimit }) => `${name} (${aiDailyLimit || "no limit"})`));
  return `${who} ${own.length === 1 ? "has" : "have"} their own.`;
}
