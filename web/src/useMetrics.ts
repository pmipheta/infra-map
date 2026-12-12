import { useEffect, useState } from "react";
import type { MetricsMap } from "./types";

export function useMetrics(enabled: boolean) {
  const [metrics, setMetrics] = useState<MetricsMap>({});

  useEffect(() => {
    if (!enabled) {
      setMetrics({});
      return;
    }

    let alive = true;

    const load = async () => {
      try {
        const res = await fetch("/api/metrics");
        if (!res.ok) throw new Error(await res.text());
        const data = (await res.json()) as MetricsMap;
        if (alive) setMetrics(data);
      } catch (error) {
        console.error("[metrics]", error);
      }
    };

    void load();
    const timer = setInterval(load, 5000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [enabled]);

  return metrics;
}
