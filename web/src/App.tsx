import { useMemo } from "react";
import {
  ReactFlow,
  Background,
  Controls,
  MiniMap,
  type Edge,
  type Node,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import dagre from "dagre";
import { useGraph } from "./useGraph";
import type { Graph } from "./types";

const NODE_W = 200;
const NODE_H = 76;

const HEALTH_COLOR: Record<string, string> = {
  healthy: "#22c55e",
  unhealthy: "#ef4444",
  starting: "#f59e0b",
  unknown: "#64748b",
};

function layout(graph: Graph): { nodes: Node[]; edges: Edge[] } {
  const g = new dagre.graphlib.Graph();
  g.setDefaultEdgeLabel(() => ({}));
  g.setGraph({ rankdir: "LR", nodesep: 40, ranksep: 90 });

  for (const n of graph.nodes) {
    g.setNode(n.id, { width: NODE_W, height: NODE_H });
  }
  for (const e of graph.edges) {
    g.setEdge(e.source, e.target);
  }
  dagre.layout(g);

  const nodes: Node[] = graph.nodes.map((n) => {
    const pos = g.node(n.id);
    return {
      id: n.id,
      position: { x: pos.x - NODE_W / 2, y: pos.y - NODE_H / 2 },
      data: {
        label: (
          <div style={{ textAlign: "left", lineHeight: 1.35 }}>
            <div style={{ fontWeight: 700, fontSize: 14 }}>{n.label}</div>
            <div style={{ fontSize: 11, opacity: 0.75 }}>{n.image}</div>
            <div style={{ fontSize: 11, opacity: 0.9 }}>
              {n.status} · {n.health}
            </div>
          </div>
        ),
      },
      style: {
        width: NODE_W,
        height: NODE_H,
        borderRadius: 10,
        padding: 10,
        background: "#0f172a",
        color: "#e2e8f0",
        border: `2px solid ${HEALTH_COLOR[n.health] ?? HEALTH_COLOR.unknown}`,
      },
    };
  });

  const edges: Edge[] = graph.edges.map((e, i) => ({
    id: `edge-${i}`,
    source: e.source,
    target: e.target,
    label: e.kind,
    animated: true,
    style: { stroke: "#475569" },
    labelStyle: { fill: "#94a3b8", fontSize: 11 },
  }));

  return { nodes, edges };
}

export default function App() {
  const { graph, connected } = useGraph();

  const flow = useMemo(
    () => (graph ? layout(graph) : { nodes: [], edges: [] }),
    [graph],
  );

  return (
    <div style={{ height: "100vh", background: "#020617" }}>
      <header
        style={{
          height: 56,
          display: "flex",
          alignItems: "center",
          gap: 16,
          padding: "0 20px",
          borderBottom: "1px solid #1e293b",
          color: "#e2e8f0",
          fontFamily: "system-ui, sans-serif",
        }}
      >
        <strong>infra-map</strong>
        <span style={{ color: "#94a3b8", fontSize: 13 }}>
          {graph
            ? `${graph.nodes.length} containers · ${graph.edges.length} edges`
            : "loading..."}
        </span>
        <span
          style={{
            fontSize: 12,
            color: connected ? "#22c55e" : "#f59e0b",
          }}
        >
          {connected ? "live" : "reconnecting..."}
        </span>
      </header>

      <div style={{ height: "calc(100vh - 56px)" }}>
        <ReactFlow nodes={flow.nodes} edges={flow.edges} fitView>
          <Background color="#1e293b" gap={24} />
          <Controls />
          <MiniMap pannable zoomable />
        </ReactFlow>
      </div>
    </div>
  );
}
