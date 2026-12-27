import { useEffect, useMemo, useRef, useState } from "react";
import {
  ReactFlow,
  Background,
  BackgroundVariant,
  Controls,
  MiniMap,
  MarkerType,
  useNodesState,
  type Edge,
  type Node,
  type NodeTypes,
  type ReactFlowInstance,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import dagre from "dagre";
import {
  Activity,
  Boxes,
  GitBranch,
  GitCompare,
  History,
  Layers,
  Moon,
  Network,
  RotateCcw,
  Search,
  Sun,
  X,
} from "lucide-react";
import { useGraph } from "./useGraph";
import { useMetrics } from "./useMetrics";
import { DetailPanel } from "./DetailPanel";
import { SnapshotPanel } from "./SnapshotPanel";
import { AdminAccess } from "./AdminAccess";
import { checkAdminToken, storedAdminToken, storeAdminToken } from "./auth";
import { ContainerNode } from "./nodes/ContainerNode";
import { GroupNode } from "./nodes/GroupNode";
import type {
  BlastInfo,
  DiffStatus,
  Graph,
  GraphDiff,
  GraphNode,
  MetricsMap,
  ViewingSnapshot,
} from "./types";

const NODE_W = 210;
const NODE_H = 96;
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
  blast: BlastInfo | null,
  metrics: MetricsMap,
  manualPositions: Map<string, Position>,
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
      const manual = manualPositions.get(node.id);
      const relX = manual?.x ?? x - minX + PAD;
      const relY = manual?.y ?? y - minY + HEADER;
      positions.set(node.id, { x: offsetX + relX, y: relY });

      const blastState =
        blast?.origin === node.id
          ? "origin"
          : blast?.affected.has(node.id)
            ? "affected"
            : undefined;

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
          blast: blastState,
          metrics: metrics[node.id],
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
  const [projectFilter, setProjectFilter] = useState("all");
  const [historyOpen, setHistoryOpen] = useState(false);
  const [diff, setDiff] = useState<GraphDiff | null>(null);
  const [viewing, setViewing] = useState<ViewingSnapshot | null>(null);
  const [metricsOn, setMetricsOn] = useState(false);
  const [drift, setDrift] = useState<number | null>(null);
  const [ghosts, setGhosts] = useState<
    { node: GraphNode; position: Position }[]
  >([]);
  const [theme, setTheme] = useState<"dark" | "light">(() =>
    localStorage.getItem("infra-map-theme-v2") === "dark" ? "dark" : "light",
  );
  const [adminToken, setAdminToken] = useState<string>(() => storedAdminToken());
  const [isAdmin, setIsAdmin] = useState(false);
  const [accessDialogOpen, setAccessDialogOpen] = useState(false);

  const metrics = useMetrics(metricsOn);
  const displayGraph = viewing?.graph ?? graph;
  const selectedNode = displayGraph?.nodes.find((node) => node.id === selected);

  const [nodes, setNodes, onNodesChange] = useNodesState<Node>([]);
  const manualPositions = useRef<Map<string, Position>>(new Map());
  const rfRef = useRef<ReactFlowInstance | null>(null);
  const fittedRef = useRef(false);

  const prevGraphRef = useRef<Graph | null>(null);
  const positionsRef = useRef<Map<string, Position>>(new Map());

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem("infra-map-theme-v2", theme);
  }, [theme]);

  useEffect(() => {
    let alive = true;
    if (!adminToken) {
      setIsAdmin(false);
      return;
    }
    void checkAdminToken(adminToken).then((valid) => {
      if (!alive) return;
      setIsAdmin(valid);
      if (!valid) {
        storeAdminToken("");
        setAdminToken("");
      }
    });
    return () => { alive = false; };
  }, [adminToken]);

  const acceptAdmin = (token: string) => {
    storeAdminToken(token);
    setAdminToken(token);
    setIsAdmin(true);
  };
  const signOutAdmin = () => {
    storeAdminToken("");
    setAdminToken("");
    setIsAdmin(false);
    setAccessDialogOpen(false);
  };

  const scopedGraph = useMemo(() => {
    if (!displayGraph) return null;
    if (projectFilter === "all") return displayGraph;
    const nodes = displayGraph.nodes.filter(
      (node) => node.group === projectFilter,
    );
    const ids = new Set(nodes.map((node) => node.id));
    return {
      nodes,
      edges: displayGraph.edges.filter(
        (edge) => ids.has(edge.source) && ids.has(edge.target),
      ),
      groups: displayGraph.groups.filter((group) => group.id === projectFilter),
    };
  }, [displayGraph, projectFilter]);

  const filtered = useMemo(() => {
    if (!scopedGraph) return null;
    const q = query.trim().toLowerCase();
    if (!q) return scopedGraph;
    const nodes = scopedGraph.nodes.filter((n) =>
      [n.label, n.image, n.group, n.status, n.health].some((value) =>
        value.toLowerCase().includes(q),
      ),
    );
    const ids = new Set(nodes.map((n) => n.id));
    return {
      nodes,
      edges: scopedGraph.edges.filter(
        (e) => ids.has(e.source) && ids.has(e.target),
      ),
      groups: scopedGraph.groups.filter((g) =>
        nodes.some((n) => n.group === g.id),
      ),
    };
  }, [scopedGraph, query]);

  useEffect(() => {
    if (
      projectFilter !== "all" &&
      displayGraph &&
      !displayGraph.groups.some((group) => group.id === projectFilter)
    ) {
      setProjectFilter("all");
    }
  }, [displayGraph, projectFilter]);

  const diffStatus = useMemo(() => {
    const map = new Map<string, DiffStatus>();
    if (!diff) return map;
    for (const node of diff.diff.nodes.added) map.set(node.id, "added");
    for (const node of diff.diff.nodes.changed) map.set(node.id, "changed");
    return map;
  }, [diff]);

  const blast = useMemo<BlastInfo | null>(() => {
    if (!selected || !scopedGraph) return null;
    const reverse = new Map<string, string[]>();
    for (const edge of scopedGraph.edges) {
      const list = reverse.get(edge.target) ?? [];
      list.push(edge.source);
      reverse.set(edge.target, list);
    }

    const affected = new Set<string>();
    const queue = [selected];
    while (queue.length > 0) {
      const id = queue.shift() as string;
      for (const dependent of reverse.get(id) ?? []) {
        if (!affected.has(dependent)) {
          affected.add(dependent);
          queue.push(dependent);
        }
      }
    }

    const labels = [...affected].map(
      (id) => scopedGraph.nodes.find((n) => n.id === id)?.label ?? id,
    );

    return { origin: selected, affected, labels };
  }, [selected, scopedGraph]);

  const flow = useMemo(
    () =>
      filtered
        ? layout(
            filtered,
            diffStatus,
            blast,
            metrics,
            manualPositions.current,
          )
        : { nodes: [], edges: [], positions: new Map<string, Position>() },
    [filtered, diffStatus, blast, metrics],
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

  useEffect(() => {
    let alive = true;

    const load = async () => {
      try {
        const res = await fetch("/api/drift");
        if (res.status === 404) {
          if (alive) setDrift(null);
          return;
        }
        if (!res.ok) return;
        const data = (await res.json()) as {
          diff: {
            nodes: { added: unknown[]; removed: unknown[]; changed: unknown[] };
            edges: { added: unknown[]; removed: unknown[] };
          };
        };
        const count =
          data.diff.nodes.added.length +
          data.diff.nodes.removed.length +
          data.diff.nodes.changed.length;
        if (alive) setDrift(count);
      } catch {
        // ignore drift polling errors
      }
    };

    void load();
    const timer = setInterval(load, 15000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, []);

  const ghostNodes = useMemo<Node[]>(
    () =>
      ghosts.map(({ node, position }) => ({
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
      })),
    [ghosts],
  );

  useEffect(() => {
    setNodes([...flow.nodes, ...ghostNodes]);
  }, [flow.nodes, ghostNodes, setNodes]);

  useEffect(() => {
    if (fittedRef.current || nodes.length === 0 || !rfRef.current) return;
    fittedRef.current = true;
    const timer = setTimeout(
      () => rfRef.current?.fitView({ padding: 0.18 }),
      80,
    );
    return () => clearTimeout(timer);
  }, [nodes.length]);

  useEffect(() => {
    if (!displayGraph) return;
    const ids = new Set(displayGraph.nodes.map((node) => node.id));
    for (const id of manualPositions.current.keys()) {
      if (!ids.has(id)) manualPositions.current.delete(id);
    }
  }, [displayGraph]);

  const resetLayout = () => {
    manualPositions.current.clear();
    if (!filtered) return;
    const next = layout(
      filtered,
      diffStatus,
      blast,
      metrics,
      manualPositions.current,
    );
    setNodes(next.nodes);
    requestAnimationFrame(() => rfRef.current?.fitView({ padding: 0.18 }));
  };

  const dotColor = theme === "dark" ? "#1e293b" : "#cbd5e1";
  const maskColor =
    theme === "dark" ? "rgba(2, 6, 23, 0.75)" : "rgba(241, 245, 249, 0.72)";

  const totalNodes = scopedGraph?.nodes.length ?? 0;
  const totalEdges = scopedGraph?.edges.length ?? 0;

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

        <select
          className="project-select"
          value={projectFilter}
          onChange={(event) => setProjectFilter(event.target.value)}
          title="Filter by project"
        >
          <option value="all">all projects</option>
          {displayGraph?.groups.map((group) => (
            <option key={group.id} value={group.id}>
              {group.label}
            </option>
          ))}
        </select>

        <div className="header-stats">
          <Stat
            icon={Boxes}
            label="containers"
            value={
              displayGraph
                ? query
                  ? `${filtered?.nodes.length ?? 0}/${totalNodes}`
                  : totalNodes
                : "—"
            }
          />
          <Stat
            icon={GitBranch}
            label="edges"
            value={
              displayGraph
                ? query
                  ? `${filtered?.edges.length ?? 0}/${totalEdges}`
                  : totalEdges
                : "—"
            }
          />
          <Stat
            icon={Layers}
            label="groups"
            value={scopedGraph?.groups.length ?? "—"}
          />

          {drift !== null && (
            <button
              className={`drift-pill${drift > 0 ? " warn" : ""}`}
              onClick={() => setHistoryOpen(true)}
              title="Drift from baseline"
            >
              drift {drift}
            </button>
          )}

          <span className={`live-pill ${connected ? "on" : ""}`}>
            <span className="live-dot" />
            {connected ? "live" : "reconnecting"}
          </span>

          <button
            className={`icon-button${metricsOn ? " active" : ""}`}
            onClick={() => setMetricsOn((on) => !on)}
            title="Toggle metrics"
            aria-label="Toggle metrics overlay"
            aria-pressed={metricsOn}
          >
            <Activity size={16} />
          </button>

          <button
            className={`icon-button${historyOpen ? " active" : ""}`}
            onClick={() => setHistoryOpen((open) => !open)}
            title="Snapshot history"
            aria-label="Toggle snapshot history"
            aria-pressed={historyOpen}
          >
            <History size={16} />
          </button>

          <button
            className="icon-button"
            onClick={resetLayout}
            title="Reset layout"
            aria-label="Reset graph layout"
          >
            <RotateCcw size={16} />
          </button>

          <button
            className="icon-button"
            onClick={() =>
              setTheme((current) => (current === "dark" ? "light" : "dark"))
            }
            title="Toggle theme"
            aria-label="Toggle color theme"
          >
            {theme === "dark" ? <Sun size={16} /> : <Moon size={16} />}
          </button>
        </div>
      </header>

      <AdminAccess
        isAdmin={isAdmin}
        onAuthenticated={acceptAdmin}
        onSignOut={signOutAdmin}
        dialogOpen={accessDialogOpen}
        setDialogOpen={setAccessDialogOpen}
      />

      <main className="canvas-wrap">
        {viewing && (
          <div className="view-banner">
            <History size={14} />
            <span>
              viewing {new Date(viewing.createdAt).toLocaleString()}
            </span>
            <button className="link-button" onClick={() => setViewing(null)}>
              back to live
            </button>
          </div>
        )}

        {diff && (
          <div className="diff-banner">
            <GitCompare size={14} />
            <span>
              comparing with {new Date(diff.from.createdAt).toLocaleString()}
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
          nodes={nodes}
          edges={flow.edges}
          nodeTypes={nodeTypes}
          onNodesChange={onNodesChange}
          onInit={(instance) => {
            rfRef.current = instance;
          }}
          onNodeDrag={(_, node) => {
            if (node.type === "container") {
              manualPositions.current.set(node.id, node.position);
            }
          }}
          onNodeDragStop={(_, node) => {
            if (node.type === "container") {
              manualPositions.current.set(node.id, node.position);
            }
          }}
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
          <div className="empty-state">no services match “{query}”</div>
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
            onView={setViewing}
            isAdmin={isAdmin}
            token={adminToken}
            onAuthExpired={signOutAdmin}
          />
        )}

        {selected && (
          <DetailPanel
            id={selected}
            node={selectedNode}
            onClose={() => setSelected(null)}
            isAdmin={isAdmin}
            token={adminToken}
            onAuthExpired={signOutAdmin}
            onNeedAdmin={() => setAccessDialogOpen(true)}
            blast={
              blast
                ? { count: blast.affected.size, labels: blast.labels }
                : undefined
            }
          />
        )}
      </main>
    </div>
  );
}
