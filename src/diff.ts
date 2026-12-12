import type { Graph, GraphEdge, GraphNode } from "./graph.js";

export type NodeRef = Pick<
  GraphNode,
  "id" | "label" | "group" | "image" | "status" | "health"
>;

export type EdgeRef = Pick<GraphEdge, "source" | "target" | "kind">;

export type GraphDiff = {
  nodes: {
    added: NodeRef[];
    removed: NodeRef[];
    changed: { id: string; label: string; before: NodeRef; after: NodeRef }[];
  };
  edges: {
    added: EdgeRef[];
    removed: EdgeRef[];
  };
};

function toRef(node: GraphNode): NodeRef {
  return {
    id: node.id,
    label: node.label,
    group: node.group,
    image: node.image,
    status: node.status,
    health: node.health,
  };
}

function edgeKey(edge: GraphEdge) {
  return `${edge.source}->${edge.target}:${edge.kind}`;
}

export function diffGraphs(from: Graph, to: Graph): GraphDiff {
  const fromNodes = new Map(from.nodes.map((node) => [node.id, node]));
  const toNodes = new Map(to.nodes.map((node) => [node.id, node]));

  const added = to.nodes.filter((node) => !fromNodes.has(node.id)).map(toRef);
  const removed = from.nodes.filter((node) => !toNodes.has(node.id)).map(toRef);

  const changed: GraphDiff["nodes"]["changed"] = [];
  for (const node of to.nodes) {
    const before = fromNodes.get(node.id);
    if (!before) continue;
    if (
      before.status !== node.status ||
      before.health !== node.health ||
      before.image !== node.image
    ) {
      changed.push({
        id: node.id,
        label: node.label,
        before: toRef(before),
        after: toRef(node),
      });
    }
  }

  const fromEdges = new Map(from.edges.map((edge) => [edgeKey(edge), edge]));
  const toEdges = new Map(to.edges.map((edge) => [edgeKey(edge), edge]));

  const edgesAdded = to.edges
    .filter((edge) => !fromEdges.has(edgeKey(edge)))
    .map(({ source, target, kind }) => ({ source, target, kind }));
  const edgesRemoved = from.edges
    .filter((edge) => !toEdges.has(edgeKey(edge)))
    .map(({ source, target, kind }) => ({ source, target, kind }));

  return {
    nodes: { added, removed, changed },
    edges: { added: edgesAdded, removed: edgesRemoved },
  };
}
