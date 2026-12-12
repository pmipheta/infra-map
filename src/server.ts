import { createServer } from "node:http";
import express from "express";
import Docker from "dockerode";
import { buildGraph } from "./graph.js";
import { setupWebSocket } from "./ws.js";

const app = express();
const docker = new Docker({ host: "127.0.0.1", port: 2375 });

app.get("/api/graph", async (_req, res) => {
  try {
    const graph = await buildGraph(docker);
    res.json(graph);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: String(err) });
  }
});

const port = Number(process.env.PORT ?? 4000);
const server = createServer(app);

setupWebSocket(server, docker);

server.listen(port, () => {
  console.log(`[infra-map] API + WS listening on http://localhost:${port}`);
});
