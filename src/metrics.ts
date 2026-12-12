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

export async function collectMetrics(
  docker: Docker,
): Promise<Record<string, ContainerMetrics>> {
  const containers = await docker.listContainers();

  const entries = await Promise.all(
    containers.map(async (container) => {
      try {
        const stats = (await docker
          .getContainer(container.Id)
          .stats({ stream: false })) as DockerStats;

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
    }),
  );

  return Object.fromEntries(entries);
}
