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

function telegramConfig() {
  const token = process.env.TELEGRAM_BOT_TOKEN?.trim();
  const chatId = process.env.TELEGRAM_CHAT_ID?.trim();
  if (!token || !chatId) return null;
  return {
    token,
    chatId,
    base:
      process.env.TELEGRAM_API_BASE?.trim() || "https://api.telegram.org",
  };
}

async function sendTelegram(text: string): Promise<boolean> {
  const config = telegramConfig();
  if (!config) return false;

  try {
    const res = await fetch(
      `${config.base}/bot${config.token}/sendMessage`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          chat_id: config.chatId,
          text,
          disable_web_page_preview: true,
        }),
      },
    );

    if (!res.ok) {
      console.error(
        "[alerts] telegram failed:",
        res.status,
        await res.text(),
      );
      return false;
    }
    return true;
  } catch (error) {
    console.error("[alerts] telegram error:", error);
    return false;
  }
}

async function sendWebhook(text: string): Promise<boolean> {
  const url = webhookUrl();
  if (!url) return false;

  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ content: text, text }),
    });
    return res.ok;
  } catch (error) {
    console.error("[alerts] webhook failed:", error);
    return false;
  }
}

async function send(text: string): Promise<boolean> {
  const [telegram, webhook] = await Promise.all([
    sendTelegram(text),
    sendWebhook(text),
  ]);
  return telegram || webhook;
}

export function alertsConfigured() {
  return Boolean(telegramConfig() || webhookUrl());
}

export async function checkAlerts(graph: Graph) {
  if (!alertsConfigured()) return;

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
  const sent = await send("🧪 infra-map test alert");
  return {
    sent,
    telegram: Boolean(telegramConfig()),
    webhook: Boolean(webhookUrl()),
  };
}
