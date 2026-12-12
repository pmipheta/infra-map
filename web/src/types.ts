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
