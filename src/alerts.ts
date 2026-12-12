import type { Graph } from "./graph.js";

type AlertState = {
  health: string;
  lastSent: number;
};

const COOLDOWN_MS = 5 * 60 * 1000;
const state = new Map<string, AlertState>();

function webhookUrl() {
  return process.env.ALERT_WEBHOOK_URL?.trim();
}

async function send(text: string) {
  const url = webhookUrl();
  if (!url) return;

  try {
    await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ content: text, text }),
    });
  } catch (error) {
    console.error("[alerts] webhook failed:", error);
  }
}

export async function checkAlerts(graph: Graph) {
  if (!webhookUrl()) return;

  const now = Date.now();

  for (const node of graph.nodes) {
    const previous = state.get(node.id);
    const unhealthy = node.health === "unhealthy";

    if (
      unhealthy &&
      previous?.health !== "unhealthy" &&
      now - (previous?.lastSent ?? 0) > COOLDOWN_MS
    ) {
      state.set(node.id, { health: node.health, lastSent: now });
      await send(
        `🔴 ${node.label} (${node.group}) is ${node.status} / ${node.health}`,
      );
    } else if (!unhealthy && previous?.health === "unhealthy") {
      state.set(node.id, {
        health: node.health,
        lastSent: previous.lastSent,
      });
      await send(`🟢 ${node.label} (${node.group}) recovered / ${node.health}`);
    } else {
      state.set(node.id, {
        health: node.health,
        lastSent: previous?.lastSent ?? 0,
      });
    }
  }
}

export async function sendTestAlert() {
  await send("🧪 infra-map test alert");
}
