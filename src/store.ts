import { createHash, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { Graph } from "./graph.js";

export type Snapshot = {
  id: string;
  createdAt: string;
  hash: string;
  graph: Graph;
};

export type SnapshotMeta = {
  id: string;
  createdAt: string;
  nodes: number;
  edges: number;
};

const DATA_DIR = process.env.DATA_DIR ?? path.resolve(process.cwd(), "data");
const FILE = path.join(DATA_DIR, "snapshots.json");
const META_FILE = path.join(DATA_DIR, "meta.json");
const MAX_SNAPSHOTS = 100;
const MIN_INTERVAL_MS = 5000;

type Meta = {
  baselineId?: string;
};

let cache: Snapshot[] | null = null;
let metaCache: Meta | null = null;

function load(): Snapshot[] {
  if (cache) return cache;
  if (!existsSync(FILE)) {
    cache = [];
    return cache;
  }
  try {
    cache = JSON.parse(readFileSync(FILE, "utf8")) as Snapshot[];
  } catch {
    cache = [];
  }
  return cache;
}

function persist() {
  mkdirSync(DATA_DIR, { recursive: true });
  const temp = `${FILE}.tmp`;
  writeFileSync(temp, JSON.stringify(load(), null, 2), "utf8");
  renameSync(temp, FILE);
}

function hashGraph(graph: Graph) {
  return createHash("sha1").update(JSON.stringify(graph)).digest("hex");
}

export function listSnapshots(): SnapshotMeta[] {
  return load()
    .map((snapshot) => ({
      id: snapshot.id,
      createdAt: snapshot.createdAt,
      nodes: snapshot.graph.nodes.length,
      edges: snapshot.graph.edges.length,
    }))
    .reverse();
}

export function getSnapshot(id: string): Snapshot | undefined {
  return load().find((snapshot) => snapshot.id === id);
}

export function latestSnapshot(): Snapshot | undefined {
  return load().at(-1);
}

function loadMeta(): Meta {
  if (metaCache) return metaCache;
  if (!existsSync(META_FILE)) {
    metaCache = {};
    return metaCache;
  }
  try {
    metaCache = JSON.parse(readFileSync(META_FILE, "utf8")) as Meta;
  } catch {
    metaCache = {};
  }
  return metaCache;
}

export function getBaselineId(): string | undefined {
  return loadMeta().baselineId;
}

export function setBaselineId(id: string | undefined) {
  metaCache = { ...loadMeta(), baselineId: id };
  mkdirSync(DATA_DIR, { recursive: true });
  writeFileSync(META_FILE, JSON.stringify(metaCache, null, 2), "utf8");
}

export function addSnapshot(graph: Graph, force = false): Snapshot {
  const snapshots = load();
  const hash = hashGraph(graph);
  const last = snapshots.at(-1);

  if (!force && last) {
    if (last.hash === hash) return last;
    if (Date.now() - Date.parse(last.createdAt) < MIN_INTERVAL_MS) return last;
  }

  const snapshot: Snapshot = {
    id: randomUUID(),
    createdAt: new Date().toISOString(),
    hash,
    graph,
  };

  snapshots.push(snapshot);
  if (snapshots.length > MAX_SNAPSHOTS) {
    snapshots.splice(0, snapshots.length - MAX_SNAPSHOTS);
  }
  persist();
  return snapshot;
}
