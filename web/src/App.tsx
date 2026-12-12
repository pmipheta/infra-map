import { useMemo, useState } from "react";
import {
  ReactFlow,
  Background,
  BackgroundVariant,
  Controls,
  MiniMap,
  MarkerType,
  type Edge,
  type Node,
  type NodeTypes,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import dagre from "dagre";
import { Boxes, GitBranch, Layers, Network } from "lucide-react";
import { useGraph } from "./useGraph";
import { DetailPanel } from "./DetailPanel";
import { ContainerNode } from "./nodes/ContainerNode";
import { GroupNode } from "./nodes/GroupNode";
import type { Graph, GraphNode } from "./types";

const NODE_W = 210;
const NODE_H = 84;
const PAD = 26;
const HEADER = 42;
const GROUP_GAP = 70;

const nodeTypes: NodeTypes = {
  container: ContainerNode,
  group: GroupNode,
};

function colorFor(id: string) {
  let hash = 0;
  for (let i = 0; i < id.length; i += 1) {
    hash = (hash * 31 + id.charCodeAt(i)) % 360;
  }
  return `hsl(${hash} 72% 62%)`;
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
    g.setGraph({ rankdir: "LR", nodesep: 44, ranksep: 96 });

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
    const accent = colorFor(groupId);
    const label =
      graph.groups.find((gr) => gr.id === groupId)?.label ?? groupId;

    groups.push({
      id: groupNodeId,
      type: "group",
      position: { x: offsetX, y: 0 },
      data: { label, count: members.length, color: accent },
      style: { width: groupW, height: groupH },
      draggable: false,
      selectable: false,
      zIndex: 0,
    });

    for (const { node, x, y } of positioned) {
      children.push({
        id: node.id,
        type: "container",
        parentId: groupNodeId,
        extent: "parent",
        position: {
          x: x - minX + PAD,
          y: y - minY + HEADER,
        },
        data: {
          label: node.label,
          image: node.image,
          status: node.status,
          health: node.health,
          group: node.group,
        },
        zIndex: 1,
      });
    }

    offsetX += groupW + GROUP_GAP;
  }

  const edges: Edge[] = graph.edges.map((e, i) => ({
    id: `edge-${i}`,
    source: e.source,
    target: e.target,
    type: "smoothstep",
    animated: true,
    label: e.kind === "depends_on" ? "depends on" : "env",
    markerEnd: {
      type: MarkerType.ArrowClosed,
      width: 16,
      height: 16,
      color: "#64748b",
    },
    style: { stroke: "#475569", strokeWidth: 1.5 },
    labelStyle: { fill: "#cbd5e1", fontSize: 10 },
    labelBgStyle: { fill: "#0b1220", fillOpacity: 0.92 },
    labelBgPadding: [6, 3],
    labelBgBorderRadius: 6,
  }));

  return { nodes: [...groups, ...children], edges };
}

function Stat({
  icon: Icon,
  label,
  value,
}: {
  icon: typeof Boxes;
  label: string;
  value: string | number;
}) {
  return (
    <div className="stat">
      <Icon size={15} />
      <div>
        <div className="stat-value">{value}</div>
        <div className="stat-label">{label}</div>
      </div>
    </div>
  );
}

export default function App() {
  const { graph, connected } = useGraph();
  const [selected, setSelected] = useState<string | null>(null);

  const flow = useMemo(
    () => (graph ? layout(graph) : { nodes: [], edges: [] }),
    [graph],
  );

  return (
    <div className="app-shell">
      <header className="app-header">
        <div className="brand">
          <div className="brand-mark">
            <Network size={19} />
          </div>
          <div className="brand-text">
            <h1>infra-map</h1>
            <p>live infrastructure topology</p>
          </div>
        </div>

        <div className="header-stats">
          <Stat icon={Boxes} label="containers" value={graph?.nodes.length ?? "—"} />
          <Stat icon={GitBranch} label="edges" value={graph?.edges.length ?? "—"} />
          <Stat icon={Layers} label="groups" value={graph?.groups.length ?? "—"} />
          <span className={`live-pill ${connected ? "on" : ""}`}>
            <span className="live-dot" />
            {connected ? "live" : "reconnecting"}
          </span>
        </div>
      </header>

      <main className="canvas-wrap">
        <ReactFlow
          nodes={flow.nodes}
          edges={flow.edges}
          nodeTypes={nodeTypes}
          fitView
          fitViewOptions={{ padding: 0.18 }}
          minZoom={0.2}
          maxZoom={1.8}
          onNodeClick={(_, node) => {
            if (node.type === "group") return;
            setSelected(node.id);
          }}
          onPaneClick={() => setSelected(null)}
        >
          <Background
            variant={BackgroundVariant.Dots}
            gap={22}
            size={1}
            color="#1e293b"
          />
          <Controls showInteractive={false} />
          <MiniMap
            pannable
            zoomable
            nodeColor={(node) => {
              const health = (node.data as { health?: string }).health;
              if (health === "healthy") return "#22c55e";
              if (health === "unhealthy") return "#ef4444";
              if (health === "starting") return "#f59e0b";
              return node.type === "group" ? "#1e293b" : "#64748b";
            }}
            maskColor="rgba(2, 6, 23, 0.75)"
          />
        </ReactFlow>

        <div className="legend">
          <div className="legend-title">health</div>
          <div className="legend-row">
            <span className="status-dot healthy" /> healthy
          </div>
          <div className="legend-row">
            <span className="status-dot starting" /> starting
          </div>
          <div className="legend-row">
            <span className="status-dot unhealthy" /> unhealthy
          </div>
          <div className="legend-row">
            <span className="status-dot unknown" /> unknown
          </div>
          <div className="legend-divider" />
          <div className="legend-row">
            <span className="legend-line" /> dependency
          </div>
        </div>
      </main>

      {selected && (
        <DetailPanel id={selected} onClose={() => setSelected(null)} />
      )}
    </div>
  );
}
