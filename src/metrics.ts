import type Docker from "dockerode";

export type ContainerMetrics = {
  cpu: number;
  memory: number;
  limit: number;
};

type DockerStats = {
  cpu_stats?: {
    cpu_usage?: { total_usage?: number; percpu_usage?: number[] };
    system_cpu_usage?: number;
    online_cpus?: number;
  };
  precpu_stats?: {
    cpu_usage?: { total_usage?: number };
    system_cpu_usage?: number;
  };
  memory_stats?: {
    usage?: number;
    limit?: number;
    stats?: { cache?: number; inactive_file?: number };
  };
};

const STATS_TIMEOUT_MS = 4000;
const MAX_CONCURRENCY = 8;

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;

  const timeout = new Promise<T>((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error("stats timeout")), ms);
  });

  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

/** Run `fn` over `items` with a bounded number of parallel workers. */
async function mapLimit<T, R>(
  items: T[],
  limit: number,
  fn: (item: T) => Promise<R>,
): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let cursor = 0;

  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (true) {
      const index = cursor;
      cursor += 1;

      if (index >= items.length) return;

      results[index] = await fn(items[index]);
    }
  });

  await Promise.all(workers);

  return results;
}

export async function collectMetrics(
  docker: Docker,
): Promise<Record<string, ContainerMetrics>> {
  const containers = await docker.listContainers();

  const entries = await mapLimit(containers, MAX_CONCURRENCY, async (container) => {
    try {
      const stats = (await withTimeout(
        docker.getContainer(container.Id).stats({ stream: false }) as Promise<DockerStats>,
        STATS_TIMEOUT_MS,
      )) as DockerStats;

      const cpuDelta =
        (stats.cpu_stats?.cpu_usage?.total_usage ?? 0) -
        (stats.precpu_stats?.cpu_usage?.total_usage ?? 0);
      const systemDelta =
        (stats.cpu_stats?.system_cpu_usage ?? 0) -
        (stats.precpu_stats?.system_cpu_usage ?? 0);
      const cpus =
        stats.cpu_stats?.online_cpus ??
        stats.cpu_stats?.cpu_usage?.percpu_usage?.length ??
        1;

      const cpu =
        systemDelta > 0 && cpuDelta > 0
          ? (cpuDelta / systemDelta) * cpus * 100
          : 0;

      const usage = stats.memory_stats?.usage ?? 0;
      const cache =
        stats.memory_stats?.stats?.inactive_file ??
        stats.memory_stats?.stats?.cache ??
        0;

      return [
        container.Id,
        {
          cpu: Math.round(cpu * 10) / 10,
          memory: Math.max(0, usage - cache),
          limit: stats.memory_stats?.limit ?? 0,
        },
      ] as const;
    } catch {
      return [
        container.Id,
        { cpu: 0, memory: 0, limit: 0 },
      ] as const;
    }
  });

  return Object.fromEntries(entries);
}
