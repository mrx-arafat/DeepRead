import { useEffect, useEffectEvent } from "react";

type Watcher = { onclose: (() => void) | null; destroy: () => void };

/**
 * On an Android phone, Back closes what is open over the page, as it closes any sheet there, rather than leaving the
 * book. Only where the browser offers it (CloseWatcher): a made-up history entry would break Back everywhere else.
 * With a mouse, Escape already does this. `open` names what is on top: one watcher closes one thing.
 */
export function useBackCloses(open: string | null, close: () => void): void {
  const onClose = useEffectEvent(close);
  useEffect(() => {
    const Maker = (window as { CloseWatcher?: new () => Watcher }).CloseWatcher;
    if (!open || !Maker || !matchMedia("(pointer: coarse)").matches) return;
    const watcher = new Maker();
    watcher.onclose = () => onClose();
    return () => watcher.destroy();
  }, [open]);
}
