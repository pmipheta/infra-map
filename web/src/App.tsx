import { useEffect, useMemo, useState } from "react";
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

type Graph = {
  nodes: {
    id: string;
    label: string;
    group: string;
    status: string;
    health: "healthy" | "unhealthy" | "starting" | "unknown";
    image: string;
  }[];
  edges: { source: string; target: string; kind: string }[];
  groups: { id: string; label: string }[];
};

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
  const [graph, setGraph] = useState<Graph | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;

    const load = async () => {
      try {
        const res = await fetch("/api/graph");
        if (!res.ok) throw new Error(await res.text());
        const data = (await res.json()) as Graph;
        if (alive) {
          setGraph(data);
          setError(null);
        }
      } catch (err) {
        if (alive) setError(String(err));
      }
    };

    load();
    const timer = setInterval(load, 3000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, []);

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
          {graph ? `${graph.nodes.length} containers · ${graph.edges.length} edges` : "loading..."}
        </span>
        {error && <span style={{ color: "#f87171", fontSize: 12 }}>{error}</span>}
      </header>

      <div style={{ height: "calc(100vh - 56px)" }}>
        <ReactFlow
          nodes={flow.nodes}
          edges={flow.edges}
          fitView
          proOptions={{ hideAttribution: true }}
          colorMode="dark"
        >
          <Background color="#1e293b" gap={24} />
          <Controls />
          <MiniMap pannable zoomable />
        </ReactFlow>
      </div>
    </div>
  );
}
