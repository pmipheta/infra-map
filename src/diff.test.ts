import { describe, expect, it } from "vitest";
import { diffGraphs } from "./diff.js";
import type { Graph, GraphEdge, GraphNode } from "./graph.js";

function node(
  id: string,
  health: GraphNode["health"] = "unknown",
): GraphNode {
  return {
    id,
    label: id,
    kind: "container",
    group: "demo",
    status: "running",
    health,
    image: "test",
  };
}

function edge(source: string, target: string): GraphEdge {
  return { source, target, kind: "depends_on" };
}

function graph(nodes: GraphNode[], edges: GraphEdge[] = []): Graph {
  return {
    nodes,
    edges,
    groups: [{ id: "demo", label: "demo" }],
  };
}

describe("diffGraphs", () => {
  it("detects added, removed, and changed nodes", () => {
    const before = graph([node("a"), node("b", "healthy")], [edge("a", "b")]);
    const after = graph([node("b", "unhealthy"), node("c")], [edge("b", "c")]);

    const diff = diffGraphs(before, after);

    expect(diff.nodes.added.map((n) => n.id)).toEqual(["c"]);
    expect(diff.nodes.removed.map((n) => n.id)).toEqual(["a"]);
    expect(diff.nodes.changed).toHaveLength(1);
    expect(diff.nodes.changed[0].id).toBe("b");
    expect(diff.nodes.changed[0].before.health).toBe("healthy");
    expect(diff.nodes.changed[0].after.health).toBe("unhealthy");
    expect(diff.edges.added).toEqual([
      { source: "b", target: "c", kind: "depends_on" },
    ]);
    expect(diff.edges.removed).toEqual([
      { source: "a", target: "b", kind: "depends_on" },
    ]);
  });

  it("returns an empty diff for identical graphs", () => {
    const value = graph([node("a")], []);
    const diff = diffGraphs(value, value);

    expect(diff.nodes.added).toEqual([]);
    expect(diff.nodes.removed).toEqual([]);
    expect(diff.nodes.changed).toEqual([]);
    expect(diff.edges.added).toEqual([]);
    expect(diff.edges.removed).toEqual([]);
  });
});
