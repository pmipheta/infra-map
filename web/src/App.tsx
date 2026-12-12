import { useMemo, useState } from "react";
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
import { DetailPanel } from "./DetailPanel";
import type { Graph, GraphNode } from "./types";

const NODE_W = 200;
const NODE_H = 76;
const PAD = 24;
const HEADER = 36;
const GROUP_GAP = 60;

const HEALTH_COLOR: Record<string, string> = {
  healthy: "#22c55e",
  unhealthy: "#ef4444",
  starting: "#f59e0b",
  unknown: "#64748b",
};

function nodeStyle(n: GraphNode) {
  return {
    width: NODE_W,
    height: NODE_H,
    borderRadius: 10,
    padding: 10,
    background: "#0f172a",
    color: "#e2e8f0",
    border: `2px solid ${HEALTH_COLOR[n.health] ?? HEALTH_COLOR.unknown}`,
  };
}

function nodeLabel(n: GraphNode) {
  return (
    <div style={{ textAlign: "left", lineHeight: 1.35 }}>
      <div style={{ fontWeight: 700, fontSize: 14 }}>{n.label}</div>
      <div style={{ fontSize: 11, opacity: 0.75 }}>{n.image}</div>
      <div style={{ fontSize: 11, opacity: 0.9 }}>
        {n.status} · {n.health}
      </div>
    </div>
  );
}

function layout(graph: Graph): { nodes: Node[]; edges: Edge[] } {
  const byGroup = new Map<string, GraphNode[]>();
  for (const n of graph.nodes) {
    const list = byGroup.get(n.group) ?? [];
    list.push(n);
    byGroup.set(n.group, list);
  }

  const groups: Node[] = [];
  const children: Node[] = [];
  let offsetX = 0;

  for (const [groupId, members] of byGroup) {
    const memberIds = new Set(members.map((m) => m.id));
    const g = new dagre.graphlib.Graph();
    g.setDefaultEdgeLabel(() => ({}));
    g.setGraph({ rankdir: "LR", nodesep: 40, ranksep: 90 });

    for (const m of members) {
      g.setNode(m.id, { width: NODE_W, height: NODE_H });
    }
    for (const e of graph.edges) {
      if (memberIds.has(e.source) && memberIds.has(e.target)) {
        g.setEdge(e.source, e.target);
      }
    }
    dagre.layout(g);

    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    const positioned = members.map((m) => {
      const pos = g.node(m.id);
      const x = pos.x - NODE_W / 2;
      const y = pos.y - NODE_H / 2;
      minX = Math.min(minX, x);
      minY = Math.min(minY, y);
      maxX = Math.max(maxX, x + NODE_W);
      maxY = Math.max(maxY, y + NODE_H);
      return { node: m, x, y };
    });

    const groupW = maxX - minX + PAD * 2;
    const groupH = maxY - minY + PAD * 2 + HEADER;
    const groupNodeId = `group-${groupId}`;
    const label =
      graph.groups.find((gr) => gr.id === groupId)?.label ?? groupId;

    groups.push({
      id: groupNodeId,
      type: "group",
      position: { x: offsetX, y: 0 },
      data: { label },
      style: {
        width: groupW,
        height: groupH,
        background: "#0b1220",
        border: "1px solid #1e293b",
        borderRadius: 14,
        color: "#94a3b8",
        fontSize: 12,
        padding: 8,
      },
      draggable: false,
      selectable: false,
    });

    for (const { node, x, y } of positioned) {
      children.push({
        id: node.id,
        parentId: groupNodeId,
        extent: "parent",
        position: {
          x: x - minX + PAD,
          y: y - minY + HEADER,
        },
        data: { label: nodeLabel(node) },
        style: nodeStyle(node),
      });
    }

    offsetX += groupW + GROUP_GAP;
  }

  const edges: Edge[] = graph.edges.map((e, i) => ({
    id: `edge-${i}`,
    source: e.source,
    target: e.target,
    label: e.kind,
    animated: true,
    style: { stroke: "#475569" },
    labelStyle: { fill: "#94a3b8", fontSize: 11 },
  }));

  return { nodes: [...groups, ...children], edges };
}

export default function App() {
  const { graph, connected } = useGraph();
  const [selected, setSelected] = useState<string | null>(null);

  const flow = useMemo(
    () => (graph ? layout(graph) : { nodes: [], edges: [] }),
    [graph],
  );

  return (
    <div style={{ height: "100vh", background: "#020617", position: "relative" }}>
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
        <ReactFlow
          nodes={flow.nodes}
          edges={flow.edges}
          fitView
          onNodeClick={(_, node) => {
            if (node.type === "group") return;
            setSelected(node.id);
          }}
        >
          <Background color="#1e293b" gap={24} />
          <Controls />
          <MiniMap pannable zoomable />
        </ReactFlow>
      </div>

      {selected && (
        <DetailPanel id={selected} onClose={() => setSelected(null)} />
      )}
    </div>
  );
}
