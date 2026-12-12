import { useEffect, useMemo, useRef, useState } from "react";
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
import {
  Boxes,
  GitBranch,
  GitCompare,
  History,
  Layers,
  Moon,
  Network,
  Search,
  Sun,
  X,
} from "lucide-react";
import { useGraph } from "./useGraph";
import { DetailPanel } from "./DetailPanel";
import { SnapshotPanel } from "./SnapshotPanel";
import { ContainerNode } from "./nodes/ContainerNode";
import { GroupNode } from "./nodes/GroupNode";
import type { DiffStatus, Graph, GraphDiff, GraphNode } from "./types";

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

type Position = { x: number; y: number };

function layout(
  graph: Graph,
  diffStatus: Map<string, DiffStatus>,
): { nodes: Node[]; edges: Edge[]; positions: Map<string, Position> } {
  const byGroup = new Map<string, GraphNode[]>();
  for (const n of graph.nodes) {
    const list = byGroup.get(n.group) ?? [];
    list.push(n);
    byGroup.set(n.group, list);
  }

  const groups: Node[] = [];
  const children: Node[] = [];
  const positions = new Map<string, Position>();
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
      const relX = x - minX + PAD;
      const relY = y - minY + HEADER;
      positions.set(node.id, { x: offsetX + relX, y: relY });
      children.push({
        id: node.id,
        type: "container",
        parentId: groupNodeId,
        extent: "parent",
        position: { x: relX, y: relY },
        data: {
          label: node.label,
          image: node.image,
          status: node.status,
          health: node.health,
          group: node.group,
          diff: diffStatus.get(node.id),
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
    style: { stroke: "#64748b", strokeWidth: 1.5 },
    labelStyle: { fill: "#94a3b8", fontSize: 10 },
    labelBgStyle: { fill: "var(--label-bg)", fillOpacity: 0.9 },
    labelBgPadding: [6, 3],
    labelBgBorderRadius: 6,
  }));

  return { nodes: [...groups, ...children], edges, positions };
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
  const [query, setQuery] = useState("");
  const [historyOpen, setHistoryOpen] = useState(false);
  const [diff, setDiff] = useState<GraphDiff | null>(null);
  const [ghosts, setGhosts] = useState<
    { node: GraphNode; position: Position }[]
  >([]);
  const [theme, setTheme] = useState<"dark" | "light">(() =>
    localStorage.getItem("infra-map-theme") === "light" ? "light" : "dark",
  );

  const prevGraphRef = useRef<Graph | null>(null);
  const positionsRef = useRef<Map<string, Position>>(new Map());

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem("infra-map-theme", theme);
  }, [theme]);

  const filtered = useMemo(() => {
    if (!graph) return null;
    const q = query.trim().toLowerCase();
    if (!q) return graph;
    const nodes = graph.nodes.filter((n) =>
      [n.label, n.image, n.group, n.status, n.health].some((value) =>
        value.toLowerCase().includes(q),
      ),
    );
    const ids = new Set(nodes.map((n) => n.id));
    return {
      nodes,
      edges: graph.edges.filter(
        (e) => ids.has(e.source) && ids.has(e.target),
      ),
      groups: graph.groups.filter((g) => nodes.some((n) => n.group === g.id)),
    };
  }, [graph, query]);

  const diffStatus = useMemo(() => {
    const map = new Map<string, DiffStatus>();
    if (!diff) return map;
    for (const node of diff.diff.nodes.added) map.set(node.id, "added");
    for (const node of diff.diff.nodes.changed) map.set(node.id, "changed");
    return map;
  }, [diff]);

  const flow = useMemo(
    () =>
      filtered
        ? layout(filtered, diffStatus)
        : { nodes: [], edges: [], positions: new Map<string, Position>() },
    [filtered, diffStatus],
  );

  useEffect(() => {
    const prev = prevGraphRef.current;
    prevGraphRef.current = graph;
    if (!graph || !prev) return;

    const nextIds = new Set(graph.nodes.map((n) => n.id));
    const removed = prev.nodes.filter((n) => !nextIds.has(n.id));
    if (removed.length === 0) return;

    const items = removed
      .map((node) => ({ node, position: positionsRef.current.get(node.id) }))
      .filter(
        (item): item is { node: GraphNode; position: Position } =>
          Boolean(item.position),
      );

    if (items.length === 0) return;
    setGhosts(items);
    const timer = setTimeout(() => setGhosts([]), 450);
    return () => clearTimeout(timer);
  }, [graph]);

  useEffect(() => {
    positionsRef.current = flow.positions;
  }, [flow]);



  const ghostNodes: Node[] = ghosts.map(({ node, position }) => ({
    id: `ghost-${node.id}`,
    type: "container",
    position,
    data: {
      label: node.label,
      image: node.image,
      status: node.status,
      health: node.health,
      group: node.group,
    },
    draggable: false,
    selectable: false,
    className: "ghost-node",
    zIndex: 2,
  }));

  const dotColor = theme === "dark" ? "#1e293b" : "#cbd5e1";
  const maskColor =
    theme === "dark" ? "rgba(2, 6, 23, 0.75)" : "rgba(241, 245, 249, 0.72)";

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

        <div className="search-box">
          <Search size={14} />
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="filter services..."
            aria-label="Filter services"
          />
          {query && (
            <button
              className="search-clear"
              onClick={() => setQuery("")}
              aria-label="Clear filter"
            >
              <X size={12} />
            </button>
          )}
        </div>

        <div className="header-stats">
          <Stat
            icon={Boxes}
            label="containers"
            value={
              graph
                ? query
                  ? `${filtered?.nodes.length ?? 0}/${graph.nodes.length}`
                  : graph.nodes.length
                : "—"
            }
          />
          <Stat
            icon={GitBranch}
            label="edges"
            value={
              graph
                ? query
                  ? `${filtered?.edges.length ?? 0}/${graph.edges.length}`
                  : graph.edges.length
                : "—"
            }
          />
          <Stat
            icon={Layers}
            label="groups"
            value={graph?.groups.length ?? "—"}
          />

          <span className={`live-pill ${connected ? "on" : ""}`}>
            <span className="live-dot" />
            {connected ? "live" : "reconnecting"}
          </span>

          <button
            className={`icon-button${historyOpen ? " active" : ""}`}
            onClick={() => setHistoryOpen((open) => !open)}
            title="Snapshot history"
          >
            <History size={16} />
          </button>

          <button
            className="icon-button"
            onClick={() =>
              setTheme((current) => (current === "dark" ? "light" : "dark"))
            }
            title="Toggle theme"
          >
            {theme === "dark" ? <Sun size={16} /> : <Moon size={16} />}
          </button>
        </div>
      </header>

      <main className="canvas-wrap">
        {diff && (
          <div className="diff-banner">
            <GitCompare size={14} />
            <span>
              comparing with{" "}
              {new Date(diff.from.createdAt).toLocaleString()}
            </span>
            <span className="diff-chip added">
              +{diff.diff.nodes.added.length}
            </span>
            <span className="diff-chip removed">
              -{diff.diff.nodes.removed.length}
            </span>
            <span className="diff-chip changed">
              ~{diff.diff.nodes.changed.length}
            </span>
            <button className="link-button" onClick={() => setDiff(null)}>
              clear
            </button>
          </div>
        )}

        <ReactFlow
          nodes={[...flow.nodes, ...ghostNodes]}
          edges={flow.edges}
          nodeTypes={nodeTypes}
          fitView
          fitViewOptions={{ padding: 0.18 }}
          minZoom={0.2}
          maxZoom={1.8}
          onNodeClick={(_, node) => {
            if (node.type === "group") return;
            if (node.id.startsWith("ghost-")) return;
            setSelected(node.id);
          }}
          onPaneClick={() => setSelected(null)}
        >
          <Background
            variant={BackgroundVariant.Dots}
            gap={22}
            size={1}
            color={dotColor}
          />
          <Controls showInteractive={false} />
          <MiniMap
            pannable
            zoomable
            bgColor={theme === "dark" ? "#0b1220" : "#ffffff"}
            maskColor={maskColor}
            nodeColor={(node) => {
              const health = (node.data as { health?: string }).health;
              if (health === "healthy") return "#22c55e";
              if (health === "unhealthy") return "#ef4444";
              if (health === "starting") return "#f59e0b";
              return node.type === "group" ? "#334155" : "#64748b";
            }}
          />
        </ReactFlow>

        {filtered && filtered.nodes.length === 0 && (
          <div className="empty-state">
            no services match “{query}”
          </div>
        )}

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

        {historyOpen && (
          <SnapshotPanel
            onClose={() => {
              setHistoryOpen(false);
              setDiff(null);
            }}
            onDiffChange={setDiff}
          />
        )}
      </main>

      {selected && (
        <DetailPanel id={selected} onClose={() => setSelected(null)} />
      )}
    </div>
  );
}
