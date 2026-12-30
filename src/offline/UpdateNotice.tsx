// Registers the service worker and, when a newer DeepRead has installed behind this page, offers it. Nothing changes
// under an open page: the new worker takes over, and the page loads again, only when the reader taps.
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { setNoticeStrip } from "../reader/sentenceView.ts";

/** How often a page left open asks whether there is a newer version, each time it comes back into view. */
const CHECK_MS = 60 * 60 * 1000;
/** How long after the notice has pushed the bars up a press may still be meant for one of them. */
const MOVED_MS = 500;

/** Whether a click on Reload was a press on a bar that has just moved away. Keys and screen readers press with `detail` 0. */
export function meantForBar(detail: number, shownFor: number): boolean {
  return detail > 0 && shownFor < MOVED_MS;
}

export function UpdateNotice() {
  const [registration, setRegistration] = useState<ServiceWorkerRegistration | null>(null);
  const notice = useRef<HTMLDivElement>(null);
  const shownAt = useRef(0);

  useEffect(() => {
    // Production builds only: in development the worker would serve yesterday's code.
    if (!import.meta.env.PROD || !("serviceWorker" in navigator)) return;
    let checked = Date.now();
    let found: ServiceWorkerRegistration | undefined;
    const offer = (worker: ServiceWorker) => {
      // With no worker in charge this is the first install, not an update.
      if (worker.state === "installed" && navigator.serviceWorker.controller) setRegistration(found!);
    };
    const check = () => {
      if (document.visibilityState !== "visible" || Date.now() - checked < CHECK_MS) return;
      checked = Date.now();
      found?.update().catch(() => {});
    };
    document.addEventListener("visibilitychange", check);
    navigator.serviceWorker.register("/sw.js").then(
      (made) => {
        found = made;
        const watch = (worker: ServiceWorker | null) => {
          if (!worker) return;
          offer(worker);
          worker.addEventListener("statechange", () => offer(worker));
        };
        watch(made.waiting);
        watch(made.installing);
        made.addEventListener("updatefound", () => watch(made.installing));
      },
      () => {},
    );
    return () => document.removeEventListener("visibilitychange", check);
  }, []);

  // The bars at the foot have moved up for the notice (styles.css): the page that follows a voice has to know, and an open
  // search, which measures how far up it reaches only when it changes size or the view does (reader/find/FindBar.tsx).
  useLayoutEffect(() => {
    if (!notice.current) return;
    shownAt.current = performance.now();
    setNoticeStrip(window.innerHeight - notice.current.offsetTop);
    window.visualViewport?.dispatchEvent(new Event("resize"));
  }, [registration]);

  function reload() {
    const waiting = registration!.waiting;
    // Another tab already took the update: loading again is all that is left.
    if (!waiting) return location.reload();
    navigator.serviceWorker.addEventListener("controllerchange", () => location.reload(), { once: true });
    waiting.postMessage("skip-waiting");
  }

  // The region is always on the page, so a screen reader hears the notice the moment it appears, and once.
  return (
    <div role="status">
      {registration && (
        <div ref={notice} className="update-notice">
          <span>DeepRead was updated.</span>
          <button type="button" className="link-button" onClick={(event) => meantForBar(event.detail, performance.now() - shownAt.current) || reload()}>
            Reload
          </button>
        </div>
      )}
    </div>
  );
}
