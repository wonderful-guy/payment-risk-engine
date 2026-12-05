import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from './api';

/** Loads a path, optionally polling. Keeps the last good data while refreshing. */
export function usePoll<T>(path: string | null, intervalMs?: number) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const reload = useCallback(() => setTick((t) => t + 1), []);
  const pathRef = useRef(path);
  pathRef.current = path;

  useEffect(() => {
    if (!path) return;
    let cancelled = false;
    const load = () =>
      api<T>(path)
        .then((d) => {
          if (!cancelled && pathRef.current === path) {
            setData(d);
            setError(null);
          }
        })
        .catch((e: Error) => !cancelled && setError(e.message));
    void load();
    const id = intervalMs ? setInterval(load, intervalMs) : undefined;
    return () => {
      cancelled = true;
      if (id) clearInterval(id);
    };
  }, [path, intervalMs, tick]);

  return { data, error, loading: data === null && error === null, reload };
}
