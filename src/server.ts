import { existsSync } from "node:fs";
import { createServer } from "node:http";
import path from "node:path";
import express from "express";
import Docker from "dockerode";
import { buildGraph } from "./graph.js";
import { diffGraphs } from "./diff.js";
import { addSnapshot, getSnapshot, listSnapshots } from "./store.js";
import { setupWebSocket } from "./ws.js";

const SECRET_KEY = /(PASS|SECRET|TOKEN|KEY|CREDENTIAL|AUTH)/i;

function maskEnv(env: string[] = []): string[] {
  return env.map((pair) => {
    const index = pair.indexOf("=");
    const key = pair.slice(0, index);
    const value = pair.slice(index + 1);

    if (SECRET_KEY.test(key)) return `${key}=***`;

    return `${key}=${value.replace(/(:\/\/[^:/@]+:)[^@]+@/, "$1***@")}`;
  });
}

function createDocker(): Docker {
  const dockerHost = process.env.DOCKER_HOST;

  if (dockerHost?.startsWith("tcp://")) {
    const url = new URL(dockerHost);
    return new Docker({
      host: url.hostname,
      port: Number(url.port || 2375),
    });
  }

  return new Docker({ host: "127.0.0.1", port: 2375 });
}

const app = express();
const docker = createDocker();

app.get("/api/graph", async (_req, res) => {
  try {
    const graph = await buildGraph(docker);
    res.json(graph);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: String(err) });
  }
});

app.get("/api/containers/:id", async (req, res) => {
  try {
    const info = await docker.getContainer(req.params.id).inspect();
    res.json({
      id: info.Id,
      name: info.Name.replace(/^\//, ""),
      image: info.Config.Image,
      status: info.State.Status,
      health: info.State.Health?.Status ?? "none",
      startedAt: info.State.StartedAt,
      ports: info.NetworkSettings?.Ports ?? {},
      env: maskEnv(info.Config.Env),
      labels: info.Config.Labels ?? {},
    });
  } catch (err) {
    console.error("[detail]", err);
    res.status(404).json({ error: "container not found" });
  }
});

app.get("/api/snapshots", (_req, res) => {
  res.json(listSnapshots());
});

app.get("/api/snapshots/:id", (req, res) => {
  const snapshot = getSnapshot(req.params.id);
  if (!snapshot) {
    return res.status(404).json({ error: "snapshot not found" });
  }
  res.json({
    id: snapshot.id,
    createdAt: snapshot.createdAt,
    graph: snapshot.graph,
  });
});

app.post("/api/snapshots", async (_req, res) => {
  try {
    const graph = await buildGraph(docker);
    const snapshot = addSnapshot(graph, true);
    res.status(201).json({
      id: snapshot.id,
      createdAt: snapshot.createdAt,
      nodes: snapshot.graph.nodes.length,
      edges: snapshot.graph.edges.length,
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: String(err) });
  }
});

app.get("/api/diff", async (req, res) => {
  const fromId = String(req.query.from ?? "");
  const toId = req.query.to ? String(req.query.to) : null;
  const from = getSnapshot(fromId);
  if (!from) {
    return res.status(404).json({ error: "from snapshot not found" });
  }

  let toGraph;
  let toMeta;
  if (toId) {
    const to = getSnapshot(toId);
    if (!to) {
      return res.status(404).json({ error: "to snapshot not found" });
    }
    toGraph = to.graph;
    toMeta = { id: to.id, createdAt: to.createdAt };
  } else {
    toGraph = await buildGraph(docker);
    toMeta = { id: "current", createdAt: new Date().toISOString() };
  }

  res.json({
    from: { id: from.id, createdAt: from.createdAt },
    to: toMeta,
    diff: diffGraphs(from.graph, toGraph),
  });
});

if (process.env.NODE_ENV === "production") {
  const webDir = path.resolve(process.cwd(), "web");
  const indexFile = path.join(webDir, "index.html");

  if (existsSync(indexFile)) {
    app.use(express.static(webDir));
    app.use((req, res, next) => {
      if (req.method !== "GET") return next();
      res.sendFile(indexFile);
    });
  }
}

const port = Number(process.env.PORT ?? 4000);
const server = createServer(app);

setupWebSocket(server, docker);

server.listen(port, () => {
  console.log(`[infra-map] API + WS listening on http://localhost:${port}`);
});

buildGraph(docker)
  .then((graph) => addSnapshot(graph, true))
  .catch((error) => console.error("[startup] snapshot failed:", error));
