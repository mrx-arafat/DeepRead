import type { ReactElement } from "react";
import { CORE, MIDDLE, OUTER } from "./favicon.ts";

/** DeepRead's mark: a D that goes inward, level by level. `live` lights the levels one after another while the page waits. */
export function Mark({ size = 44, live = false }: { size?: number; live?: boolean }): ReactElement {
  return (
    <svg className="mark" data-live={live || undefined} width={size} height={size} viewBox="2 0 100 100" aria-hidden="true">
      <g fill="none" stroke="currentColor" strokeLinejoin="round">
        <path d={OUTER} strokeWidth="8" />
        <path d={MIDDLE} strokeWidth="6.5" strokeOpacity="0.62" />
      </g>
      <path className="mark-core" d={CORE} />
    </svg>
  );
}
