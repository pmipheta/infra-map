import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Graph, GraphNode } from "./graph.js";
import { checkAlerts } from "./alerts.js";

const fetchMock = vi.fn(
  async () =>
    new Response(JSON.stringify({ ok: true }), {
      status: 200,
      headers: { "content-type": "application/json" },
    }),
);

beforeEach(() => {
  process.env.TELEGRAM_BOT_TOKEN = "token";
  process.env.TELEGRAM_CHAT_ID = "123";
  delete process.env.ALERT_WEBHOOK_URL;
  vi.stubGlobal("fetch", fetchMock);
  fetchMock.mockClear();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

function graph(id: string, health: GraphNode["health"]): Graph {
  return {
    nodes: [
      {
        id,
        label: id,
        kind: "container",
        group: "demo",
        status: health === "healthy" ? "running" : "exited",
        health,
        image: "test",
      },
    ],
    edges: [],
    groups: [{ id: "demo", label: "demo" }],
  };
}

describe("checkAlerts", () => {
  it("sends a Telegram message on the unhealthy transition", async () => {
    await checkAlerts(graph("alert-unhealthy", "unhealthy"));

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://api.telegram.org/bottoken/sendMessage");
    const body = JSON.parse(String(init.body));
    expect(body.chat_id).toBe("123");
    expect(body.text).toContain("unhealthy");
  });

  it("does not spam while the container stays unhealthy", async () => {
    await checkAlerts(graph("alert-cooldown", "unhealthy"));
    await checkAlerts(graph("alert-cooldown", "unhealthy"));

    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("sends a recovery message", async () => {
    await checkAlerts(graph("alert-recovery", "unhealthy"));
    await checkAlerts(graph("alert-recovery", "healthy"));

    expect(fetchMock).toHaveBeenCalledTimes(2);
    const body = JSON.parse(
      String((fetchMock.mock.calls[1] as [string, RequestInit])[1].body),
    );
    expect(body.text).toContain("recovered");
  });
});
