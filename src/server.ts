import { existsSync } from "node:fs";
import { createServer } from "node:http";
import path from "node:path";
import express from "express";
import Docker from "dockerode";
import { buildGraph } from "./graph.js";
import { diffGraphs } from "./diff.js";
import { decodeDockerLogs } from "./logs.js";
import { collectMetrics } from "./metrics.js";
import { createMetricsCache } from "./metricsCache.js";
import {
  alertsConfigured,
  checkAlerts,
  sendTestAlert,
} from "./alerts.js";
import {
  addDeployment,
  addSnapshot,
  getBaselineId,
  getSnapshot,
  listDeployments,
  listSnapshots,
  setBaselineId,
} from "./store.js";
import { setupWebSocket } from "./ws.js";
import { metricsHandler, metricsMiddleware } from "./observability.js";
import { verifyAdminAuthorization } from "./adminAuth.js";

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
app.use(express.json({ limit: "64kb" }));
app.use(metricsMiddleware);
app.get("/metrics", metricsHandler);
const docker = createDocker();

// Public, non-prompting capability probe for the admin sign-in dialog.
// It never exposes admin data or the hash; wrong/missing credentials return
// 200 {authenticated:false} so the browser does not display its native basic
// auth popup. Traefik still enforces Basic Auth on every real admin route.
app.get("/api/admin/session", (req, res) => {
  const authenticated = verifyAdminAuthorization(
    req.headers.authorization,
    process.env.INFRA_BASIC_AUTH_HASH ?? "",
  );
  res.setHeader("Cache-Control", "no-store");
  res.json({ authenticated });
});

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

app.get("/api/containers/:id/logs", async (req, res) => {
  try {
    const tail = Math.min(
      Math.max(Number(req.query.tail ?? 200), 1),
      1000,
    );
    const buffer = (await docker.getContainer(req.params.id).logs({
      stdout: true,
      stderr: true,
      tail,
      timestamps: false,
    })) as Buffer;
    res.type("text/plain").send(decodeDockerLogs(buffer));
  } catch (err) {
    console.error("[logs]", err);
    res.status(404).json({ error: "logs unavailable" });
  }
});

const METRICS_TTL_MS = 10_000;

const metricsCache = createMetricsCache(() => collectMetrics(docker), {
  ttlMs: METRICS_TTL_MS,
});

// Keep the cache warm so /api/metrics is a constant-time response.
const metricsTimer = setInterval(() => {
  void metricsCache.refresh().catch((err) => console.error("[metrics]", err));
}, METRICS_TTL_MS);
metricsTimer.unref();

app.get("/api/metrics", async (_req, res) => {
  const { value, stale } = metricsCache.get();

  if (value) {
    // Stale-while-revalidate: answer instantly, refresh in the background.
    if (stale) {
      void metricsCache.refresh().catch((err) => console.error("[metrics]", err));
    }

    return res.json(value);
  }

  try {
    res.json(await metricsCache.refresh());
  } catch (err) {
    console.error("[metrics]", err);
    res.status(500).json({ error: "metrics unavailable" });
  }
});

app.post("/api/alerts/test", async (_req, res) => {
  const result = await sendTestAlert();
  res.json({
    ok: result.sent,
    configured: alertsConfigured(),
    telegram: result.telegram,
    webhook: result.webhook,
  });
});

app.get("/api/deployments", (_req, res) => {
  res.json(listDeployments());
});

app.post("/api/deployments", async (req, res) => {
  const sha =
    typeof req.body?.sha === "string" ? req.body.sha.trim() : "";

  if (!sha) {
    return res.status(400).json({ error: "sha is required" });
  }

  try {
    const project =
      typeof req.body?.project === "string" && req.body.project.trim()
        ? req.body.project.trim()
        : "infra-map";
    const graph = await buildGraph(docker);
    const snapshot = addSnapshot(graph, true);
    const deployment = addDeployment({
      sha,
      project,
      snapshotId: snapshot.id,
    });
    res.status(201).json(deployment);
  } catch (err) {
    console.error("[deployment]", err);
    res.status(500).json({ error: String(err) });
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

app.post("/api/baseline", async (req, res) => {
  try {
    const requested = typeof req.body?.id === "string" ? req.body.id : null;

    if (requested) {
      const snapshot = getSnapshot(requested);
      if (!snapshot) {
        return res.status(404).json({ error: "snapshot not found" });
      }
      setBaselineId(snapshot.id);
      return res.json({
        id: snapshot.id,
        createdAt: snapshot.createdAt,
      });
    }

    const graph = await buildGraph(docker);
    const snapshot = addSnapshot(graph, true);
    setBaselineId(snapshot.id);
    res.status(201).json({
      id: snapshot.id,
      createdAt: snapshot.createdAt,
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: String(err) });
  }
});

app.get("/api/drift", async (_req, res) => {
  const baselineId = getBaselineId();
  if (!baselineId) {
    return res.status(404).json({ error: "no baseline" });
  }
  const baseline = getSnapshot(baselineId);
  if (!baseline) {
    return res.status(404).json({ error: "baseline snapshot missing" });
  }
  try {
    const current = await buildGraph(docker);
    res.json({
      baseline: { id: baseline.id, createdAt: baseline.createdAt },
      diff: diffGraphs(baseline.graph, current),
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
  .then(() => buildGraph(docker))
  .then((graph) => checkAlerts(graph))
  .catch((error) => console.error("[startup] snapshot failed:", error));
