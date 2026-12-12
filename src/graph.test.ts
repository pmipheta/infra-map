import { describe, expect, it } from "vitest";
import type Docker from "dockerode";
import { buildGraph } from "./graph.js";

const containers = [
  {
    Id: "web-id",
    Names: ["/demo-web-1"],
    Image: "traefik/whoami",
    State: "running",
    Status: "Up 1 minute (healthy)",
    Labels: {
      "com.docker.compose.project": "demo",
      "com.docker.compose.service": "web",
      "com.docker.compose.depends_on": "db:service_healthy:false",
    },
  },
  {
    Id: "db-id",
    Names: ["/demo-db-1"],
    Image: "postgres:16-alpine",
    State: "running",
    Status: "Up 1 minute (healthy)",
    Labels: {
      "com.docker.compose.project": "demo",
      "com.docker.compose.service": "db",
    },
  },
  {
    Id: "redis-id",
    Names: ["/demo-redis-1"],
    Image: "redis:7-alpine",
    State: "running",
    Status: "Up 1 minute",
    Labels: {
      "com.docker.compose.project": "demo",
      "com.docker.compose.service": "redis",
    },
  },
  {
    Id: "standalone-id",
    Names: ["/scratch"],
    Image: "busybox",
    State: "running",
    Status: "Up 1 minute",
    Labels: {},
  },
];

const env: Record<string, string[]> = {
  "web-id": [
    "DATABASE_URL=postgres://demo:demo@db:5432/demo",
    "REDIS_URL=redis://redis:6379",
  ],
  "db-id": ["POSTGRES_PASSWORD=demo"],
  "redis-id": [],
  "standalone-id": [],
};

const fakeDocker = {
  listContainers: async () => containers,
  getContainer: (id: string) => ({
    inspect: async () => ({ Config: { Env: env[id] ?? [] } }),
  }),
} as unknown as Docker;

describe("buildGraph", () => {
  it("creates nodes with compose groups and health", async () => {
    const graph = await buildGraph(fakeDocker);

    expect(graph.nodes).toHaveLength(4);
    const web = graph.nodes.find((n) => n.label === "web");
    expect(web?.group).toBe("demo");
    expect(web?.health).toBe("healthy");

    const standalone = graph.nodes.find((n) => n.label === "scratch");
    expect(standalone?.group).toBe("standalone");
  });

  it("infers depends_on and environment edges", async () => {
    const graph = await buildGraph(fakeDocker);

    expect(graph.edges).toContainEqual({
      source: "web-id",
      target: "db-id",
      kind: "depends_on",
    });
    expect(graph.edges).toContainEqual({
      source: "web-id",
      target: "redis-id",
      kind: "env",
    });
  });

  it("does not add self edges", async () => {
    const graph = await buildGraph(fakeDocker);
    expect(graph.edges.some((e) => e.source === e.target)).toBe(false);
  });
});
