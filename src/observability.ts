import type { NextFunction, Request, Response } from "express";
import client from "prom-client";

const register = new client.Registry();

client.collectDefaultMetrics({ register });

const httpRequestsTotal = new client.Counter({
  name: "http_requests_total",
  help: "Total HTTP requests handled by the app",
  labelNames: ["method", "route", "status"],
  registers: [register],
});

const httpRequestDuration = new client.Histogram({
  name: "http_request_duration_seconds",
  help: "HTTP request duration in seconds",
  labelNames: ["method", "route", "status"],
  buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5],
  registers: [register],
});

const httpRequestsInFlight = new client.Gauge({
  name: "http_requests_in_flight",
  help: "HTTP requests currently being served",
  registers: [register],
});

/**
 * Use the matched route pattern (e.g. /api/containers/:id) instead of the raw
 * URL so the label stays low-cardinality.
 */
function routeLabel(req: Request): string {
  const path = (req.route as { path?: string } | undefined)?.path;

  if (!path) return "unmatched";

  return `${req.baseUrl}${path}` || "/";
}

export function metricsMiddleware(req: Request, res: Response, next: NextFunction): void {
  if (req.path === "/metrics") {
    next();
    return;
  }

  const stopTimer = httpRequestDuration.startTimer();
  httpRequestsInFlight.inc();

  let settled = false;

  res.on("finish", () => {
    if (settled) return;
    settled = true;

    const labels = {
      method: req.method,
      route: routeLabel(req),
      status: String(res.statusCode),
    };

    stopTimer(labels);
    httpRequestsTotal.inc(labels);
    httpRequestsInFlight.dec();
  });

  res.on("close", () => {
    if (settled) return;
    settled = true;
    httpRequestsInFlight.dec();
  });

  next();
}

export async function metricsHandler(_req: Request, res: Response): Promise<void> {
  res.set("Content-Type", register.contentType);
  res.end(await register.metrics());
}
