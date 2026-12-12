import type Docker from "dockerode";

export type GraphNode = {
  id: string;
  label: string;
  kind: "container";
  group: string;
  status: string;
  health: "healthy" | "unhealthy" | "starting" | "unknown";
  image: string;
};

export type GraphEdge = {
  source: string;
  target: string;
  kind: "depends_on" | "env";
};

export type Graph = {
  nodes: GraphNode[];
  edges: GraphEdge[];
  groups: { id: string; label: string }[];
};

function healthOf(status: string, state: string): GraphNode["health"] {
  if (state !== "running") return "unhealthy";
  if (status.includes("(healthy)")) return "healthy";
  if (status.includes("(unhealthy)")) return "unhealthy";
  if (status.includes("(health: starting)")) return "starting";
  return "unknown";
}

function escapeRegExp(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export async function buildGraph(docker: Docker): Promise<Graph> {
  const containers = await docker.listContainers({ all: true });
  const nodes: GraphNode[] = [];
  const edges: GraphEdge[] = [];
  const groups = new Map<string, string>();

  const byService = new Map<string, string>();
  const byContainerName = new Map<string, string>();
  const envByContainer = new Map<string, string[]>();

  for (const c of containers) {
    const name = (c.Names?.[0] ?? c.Id.slice(0, 12)).replace(/^\//, "");
    const labels = c.Labels ?? {};
    const project = labels["com.docker.compose.project"] ?? "standalone";
    const service = labels["com.docker.compose.service"] ?? name;

    nodes.push({
      id: c.Id,
      label: service,
      kind: "container",
      group: project,
      status: c.State,
      health: healthOf(c.Status, c.State),
      image: c.Image,
    });

    groups.set(project, project);
    byService.set(`${project}/${service}`, c.Id);
    byContainerName.set(name, c.Id);

    const info = await docker.getContainer(c.Id).inspect();
    envByContainer.set(c.Id, info.Config?.Env ?? []);
  }

  const addEdge = (source: string, target: string, kind: GraphEdge["kind"]) => {
    if (source === target) return;
    if (edges.some((e) => e.source === source && e.target === target)) return;
    edges.push({ source, target, kind });
  };

  for (const c of containers) {
    const labels = c.Labels ?? {};
    const project = labels["com.docker.compose.project"] ?? "standalone";
    const self = c.Id;

    const dependsOn = labels["com.docker.compose.depends_on"] ?? "";
    for (const entry of dependsOn.split(",").filter(Boolean)) {
      const service = entry.split(":")[0];
      const target = byService.get(`${project}/${service}`);
      if (target) addEdge(self, target, "depends_on");
    }

    const values = envByContainer.get(self) ?? [];
    for (const pair of values) {
      const value = pair.slice(pair.indexOf("=") + 1);
      for (const [serviceName, targetId] of byService) {
        if (!serviceName.startsWith(`${project}/`)) continue;
        const shortName = serviceName.slice(project.length + 1);
        if (shortName.length < 2) continue;
        const pattern = new RegExp(
          `(^|[^a-zA-Z0-9_-])${escapeRegExp(shortName)}([^a-zA-Z0-9_-]|$)`,
        );
        if (pattern.test(value)) addEdge(self, targetId, "env");
      }
    }
  }

  return {
    nodes,
    edges,
    groups: [...groups].map(([id, label]) => ({ id, label })),
  };
}
