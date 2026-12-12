import type { Server } from "node:http";
import type Docker from "dockerode";
import { WebSocket, WebSocketServer } from "ws";
import { buildGraph, type Graph } from "./graph.js";
import { watchDockerEvents } from "./events.js";
import { addSnapshot } from "./store.js";
import { checkAlerts } from "./alerts.js";

export type WsMessage = {
  type: "graph";
  data: Graph;
};

function encode(graph: Graph): string {
  const message: WsMessage = { type: "graph", data: graph };
  return JSON.stringify(message);
}

export function setupWebSocket(server: Server, docker: Docker) {
  const wss = new WebSocketServer({ server, path: "/ws" });

  const broadcast = (graph: Graph) => {
    const payload = encode(graph);
    for (const client of wss.clients) {
      if (client.readyState === WebSocket.OPEN) {
        client.send(payload);
      }
    }
  };

  const sendCurrent = async (ws: WebSocket) => {
    try {
      const graph = await buildGraph(docker);
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(encode(graph));
      }
    } catch (error) {
      console.error("[ws] initial graph failed:", error);
    }
  };

  wss.on("connection", (ws) => {
    void sendCurrent(ws);
  });

  let timer: NodeJS.Timeout | undefined;
  let refreshing = false;

  const scheduleRefresh = () => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(async () => {
      if (refreshing) return;
      refreshing = true;
      try {
        const graph = await buildGraph(docker);
        broadcast(graph);
        addSnapshot(graph);
        void checkAlerts(graph);
      } catch (error) {
        console.error("[ws] refresh failed:", error);
      } finally {
        refreshing = false;
      }
    }, 300);
  };

  const stopWatching = watchDockerEvents(docker, scheduleRefresh);

  wss.on("close", () => {
    stopWatching();
    if (timer) clearTimeout(timer);
  });

  return () => {
    stopWatching();
    if (timer) clearTimeout(timer);
    wss.close();
  };
}
