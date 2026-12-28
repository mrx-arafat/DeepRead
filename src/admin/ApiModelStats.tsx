import type { ApiServiceView, OpenRouterAdminView } from "../../shared/types.ts";
import type { ServiceInUse } from "./apiServices.ts";

type Props = {
  view: OpenRouterAdminView | null;
  /** The service of the usual model, as it is kept and as this page knows it; null while there is no usual model. */
  usual: { kept: ApiServiceView; service: ServiceInUse } | null;
  /** Whether some reader has a daily limit of their own. */
  ownLimits: boolean;
};

/** "$0", "under $0.001", "$0.042", "$2.00": the key's cost is small, so a rounded-down zero would mislead. */
const dollars = (amount: number): string =>
  amount === 0 ? "$0" : amount < 0.001 ? "under $0.001" : `$${amount.toFixed(amount < 1 ? 3 : 2)}`;

/**
 * The AI services at a glance: the usual model, what its key has cost (OpenRouter says what the key has spent; a model on the
 * admin's computer costs nothing; other services do not say), and how many requests readers made today.
 */
export function ApiModelStats({ view, usual, ownLimits }: Props) {
  const service = usual?.service ?? null;
  const balance = usual?.kept.balance;
  const usedToday = Object.values(view?.usedToday ?? {}).reduce((sum, count) => sum + count, 0);
  return (
    <dl className="api-stats">
      <div className="api-stat">
        <dt>Usual model</dt>
        <dd>{view === null ? "Looking..." : (view.usualName ?? "None yet")}</dd>
        <dd className="api-stat-sub">
          {usual ? `at ${usual.kept.name}` : "Add a service and a model below"}
        </dd>
      </div>
      {service?.id === "openrouter" ? (
        <div className="api-stat">
          <dt>Credit used</dt>
          <dd>{balance ? dollars(balance.used) : "Not shown"}</dd>
          <dd className="api-stat-sub">
            {balance ? (balance.limit !== null ? `of ${dollars(balance.limit)} on this key` : "no limit on this key") : view ? "OpenRouter did not say" : "Looking..."}
          </dd>
          {balance && balance.limit !== null && balance.limit > 0 && (
            <dd className="api-meter" aria-hidden>
              <span style={{ width: `${Math.min(100, (balance.used / balance.limit) * 100)}%` }} />
            </dd>
          )}
        </div>
      ) : service?.local ? (
        <div className="api-stat">
          <dt>Cost</dt>
          <dd>Free</dd>
          <dd className="api-stat-sub">on a computer of yours</dd>
        </div>
      ) : (
        <div className="api-stat">
          <dt>Credit used</dt>
          <dd>Not shown</dd>
          <dd className="api-stat-sub">{usual ? `Not reported by ${usual.kept.name}` : "No service yet"}</dd>
        </div>
      )}
      <div className="api-stat">
        <dt>Requests today</dt>
        <dd>{usedToday}</dd>
        <dd className="api-stat-sub">{view && view.dailyLimit > 0 ? (ownLimits ? `usually up to ${view.dailyLimit} each` : `up to ${view.dailyLimit} each reader`) : ownLimits ? "usually no limit" : "no limit per reader"}</dd>
      </div>
    </dl>
  );
}
