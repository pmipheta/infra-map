export type CacheSnapshot<T> = {
  value: T | null;
  stale: boolean;
};

export type CacheOptions = {
  ttlMs: number;
  now?: () => number;
};

export type MetricsCache<T> = {
  refresh: () => Promise<T>;
  get: () => CacheSnapshot<T>;
};

/**
 * Tiny stale-while-revalidate cache with single-flight loading.
 * Concurrent refresh() calls share one loader invocation.
 */
export function createMetricsCache<T>(
  loader: () => Promise<T>,
  options: CacheOptions,
): MetricsCache<T> {
  const now = options.now ?? (() => Date.now());
  let value: T | null = null;
  let storedAt = 0;
  let inflight: Promise<T> | null = null;

  async function refresh(): Promise<T> {
    if (inflight) return inflight;

    inflight = loader()
      .then((data) => {
        value = data;
        storedAt = now();
        return data;
      })
      .finally(() => {
        inflight = null;
      });

    return inflight;
  }

  function get(): CacheSnapshot<T> {
    if (value === null) return { value: null, stale: true };
    return { value, stale: now() - storedAt > options.ttlMs };
  }

  return { refresh, get };
}
