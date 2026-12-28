import type { ApiServiceModel, ServiceReach } from "./types.ts";

type Service = { id: string; canAnswer: boolean; models: readonly ApiServiceModel[] };

/** One model of one service, with the id Ask and the admin page know it by ("service:model"). */
export type ReachedModel<S> = { id: string; service: S; model: ApiServiceModel };

/** What a list of shares gives of one service: "all" for every model on offer, the ids of the models chosen from it, or null for nothing. */
export function sharedOf(shares: readonly string[], service: string): "all" | string[] | null {
  if (shares.includes(service)) return "all";
  const chosen = shares.filter((one) => one.startsWith(`${service}:`)).map((one) => one.slice(service.length + 1));
  return chosen.length > 0 ? chosen : null;
}

/** The shares without anything of this service. */
export const withoutService = (shares: readonly string[], service: string): string[] =>
  shares.filter((one) => one !== service && !one.startsWith(`${service}:`));

/**
 * What someone gets out of the admin's API services: the model that answers them, and every model they may put a question
 * to in Ask. The server answers by this rule and the admin page shows it, so the page can never promise anything else.
 *
 * The usual model answers whoever has its service. For a reader who does not, it is the first model on offer in the
 * services they do have; a service with no key it needs, or with no model on offer, gives them nothing. Where the admin
 * chose models for them, those are all they have of that service: a private one too, and the usual one only when it is
 * among them. The admin has every service, so there it is the usual model or none.
 */
export function reachedModels<S extends Service>(services: readonly S[], usual: string | null, reach: ServiceReach): { usual: ReachedModel<S> | null; models: ReachedModel<S>[] } {
  const models = services
    .filter((service) => service.canAnswer)
    .flatMap((service) => {
      const shared = reach === "all" ? "all" : sharedOf(reach, service.id);
      return service.models
        .map((model) => ({ id: `${service.id}:${model.id}`, service, model }))
        .filter((one) => (shared === "all" ? one.model.offered || one.id === usual : shared !== null && shared.includes(one.model.id)));
    });
  const first = models.find((one) => one.id === usual) ?? (reach === "all" ? undefined : models[0]);
  return first ? { usual: first, models } : { usual: null, models: [] };
}
