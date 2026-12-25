import type { ApiServiceModel, ServiceReach } from "./types.ts";

type Service = { id: string; canAnswer: boolean; models: readonly ApiServiceModel[] };

/** One model of one service, with the id Ask and the admin page know it by ("service:model"). */
export type ReachedModel<S> = { id: string; service: S; model: ApiServiceModel };

/**
 * What someone gets out of the admin's API services: the model that answers them, and every model they may put a question
 * to in Ask. The server answers by this rule and the admin page shows it, so the page can never promise anything else.
 *
 * The usual model answers whoever has its service. For a reader who does not, it is the first model on offer in the
 * services they do have; a service with no key it needs, or with no model on offer, gives them nothing. The admin has
 * every service, so there it is the usual model or none.
 */
export function reachedModels<S extends Service>(services: readonly S[], usual: string | null, reach: ServiceReach): { usual: ReachedModel<S> | null; models: ReachedModel<S>[] } {
  const models = services
    .filter((service) => service.canAnswer && (reach === "all" || reach.includes(service.id)))
    .flatMap((service) => service.models.map((model) => ({ id: `${service.id}:${model.id}`, service, model })))
    .filter((one) => one.model.offered || one.id === usual);
  const first = models.find((one) => one.id === usual) ?? (reach === "all" ? undefined : models[0]);
  return first ? { usual: first, models } : { usual: null, models: [] };
}
