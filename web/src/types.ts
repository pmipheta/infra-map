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

export type SnapshotMeta = {
  id: string;
  createdAt: string;
  nodes: number;
  edges: number;
};

export type DiffNode = {
  id: string;
  label: string;
  group: string;
  image: string;
  status: string;
  health: string;
};

export type DiffEdge = {
  source: string;
  target: string;
  kind: string;
};

export type GraphDiff = {
  from: { id: string; createdAt: string };
  to: { id: string; createdAt: string };
  diff: {
    nodes: {
      added: DiffNode[];
      removed: DiffNode[];
      changed: {
        id: string;
        label: string;
        before: DiffNode;
        after: DiffNode;
      }[];
    };
    edges: {
      added: DiffEdge[];
      removed: DiffEdge[];
    };
  };
};

export type DiffStatus = "added" | "changed";

export type Metrics = {
  cpu: number;
  memory: number;
  limit: number;
};

export type MetricsMap = Record<string, Metrics>;

export type Deployment = {
  id: string;
  sha: string;
  project: string;
  deployedAt: string;
  snapshotId: string;
};

export type ViewingSnapshot = {
  id: string;
  createdAt: string;
  graph: Graph;
};

export type BlastInfo = {
  origin: string;
  affected: Set<string>;
  labels: string[];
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
