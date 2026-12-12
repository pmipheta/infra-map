import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Graph, GraphNode } from "./graph.js";

let store: typeof import("./store.js");
let dir: string;

beforeAll(async () => {
  dir = mkdtempSync(path.join(tmpdir(), "infra-map-store-"));
  process.env.DATA_DIR = dir;
  store = await import("./store.js");
});

afterAll(() => {
  delete process.env.DATA_DIR;
  rmSync(dir, { recursive: true, force: true });
});

function graph(health: GraphNode["health"]): Graph {
  return {
    nodes: [
      {
        id: "db",
        label: "db",
        kind: "container",
        group: "demo",
        status: "running",
        health,
        image: "postgres:16-alpine",
      },
    ],
    edges: [],
    groups: [{ id: "demo", label: "demo" }],
  };
}

describe("snapshot store", () => {
  it("captures a snapshot and deduplicates by hash", () => {
    const healthy = graph("healthy");
    const first = store.addSnapshot(healthy);

    expect(store.listSnapshots()).toHaveLength(1);
    expect(store.listSnapshots()[0].id).toBe(first.id);

    const same = store.addSnapshot(healthy);
    expect(same.id).toBe(first.id);
    expect(store.listSnapshots()).toHaveLength(1);
  });

  it("applies the 5 second floor unless forced", () => {
    const healthy = graph("healthy");
    const first = store.addSnapshot(healthy);
    const changed = graph("unhealthy");

    const throttled = store.addSnapshot(changed);
    expect(throttled.id).toBe(first.id);

    const forced = store.addSnapshot(changed, true);
    expect(forced.id).not.toBe(first.id);
    expect(store.listSnapshots()).toHaveLength(2);
  });

  it("persists snapshots and baseline to disk", () => {
    const snapshot = store.addSnapshot(graph("healthy"), true);
    store.setBaselineId(snapshot.id);

    expect(store.getBaselineId()).toBe(snapshot.id);
    expect(existsSync(path.join(dir, "snapshots.json"))).toBe(true);
    expect(existsSync(path.join(dir, "meta.json"))).toBe(true);
    expect(store.getSnapshot(snapshot.id)?.id).toBe(snapshot.id);
  });
});
