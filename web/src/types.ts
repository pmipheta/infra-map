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

export type WsMessage = {
  type: "graph";
  data: Graph;
};

export type ContainerDetail = {
  id: string;
  name: string;
  image: string;
  status: string;
  health: string;
  startedAt: string;
  ports: Record<string, { HostIp?: string; HostPort?: string }[] | null>;
  env: string[];
  labels: Record<string, string>;
};
