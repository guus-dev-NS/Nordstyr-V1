import { useCallback, useEffect, useState } from "react";
import { api } from "./api";

/** Laadt een API-pad; reload() na een wijziging. */
export function useApi<T>(path: string | null) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<Error | null>(null);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!path) return;
    setData(null);
    let live = true;
    setError(null);
    api<T>(path).then((d) => live && setData(d), (e) => live && (setError(e), setData(null)));
    return () => { live = false; };
  }, [path, tick]);
  return { data, error, reload: useCallback(() => setTick((t) => t + 1), []) };
}
