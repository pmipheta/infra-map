import { existsSync } from "node:fs";
import { createServer } from "node:http";
import path from "node:path";
import express from "express";
import Docker from "dockerode";
import { buildGraph } from "./graph.js";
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
