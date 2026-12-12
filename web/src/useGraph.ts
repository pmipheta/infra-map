import { useEffect, useState } from "react";
import type { Graph, WsMessage } from "./types";

export function useGraph() {
  const [graph, setGraph] = useState<Graph | null>(null);
  const [connected, setConnected] = useState(false);

  useEffect(() => {
    let alive = true;
    let socket: WebSocket | null = null;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;

    const loadInitial = async () => {
      try {
        const res = await fetch("/api/graph");
        if (!res.ok) throw new Error(await res.text());
        const data = (await res.json()) as Graph;
        if (alive) {
          setGraph((current) => current ?? data);
        }
      } catch (error) {
        console.error("[useGraph] initial fetch failed:", error);
      }
    };

    const connect = () => {
      const protocol = location.protocol === "https:" ? "wss" : "ws";
      socket = new WebSocket(`${protocol}://${location.host}/ws`);

      socket.onopen = () => {
        if (alive) setConnected(true);
      };

      socket.onmessage = (event) => {
        try {
          const message = JSON.parse(event.data) as WsMessage;
          if (message.type === "graph") {
            setGraph(message.data);
          }
        } catch (error) {
          console.error("[useGraph] invalid message:", error);
        }
      };

      socket.onerror = () => {
        socket?.close();
      };

      socket.onclose = () => {
        if (!alive) return;
        setConnected(false);
        retryTimer = setTimeout(connect, 2000);
      };
    };

    loadInitial();
    connect();

    return () => {
      alive = false;
      if (retryTimer) clearTimeout(retryTimer);
      socket?.close();
    };
  }, []);

  return { graph, connected };
}
