import { useEffect, useState } from "react";
import {
  Box,
  Clock,
  Crosshair,
  Globe,
  RefreshCw,
  ScrollText,
  X,
} from "lucide-react";
import type { ContainerDetail } from "./types";

type Tab = "details" | "logs";

export function DetailPanel({
  id,
  onClose,
  blast,
}: {
  id: string;
  onClose: () => void;
  blast?: { count: number; labels: string[] };
}) {
  const [detail, setDetail] = useState<ContainerDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>("details");
  const [logs, setLogs] = useState<string>("");
  const [logsError, setLogsError] = useState<string | null>(null);
  const [loadingLogs, setLoadingLogs] = useState(false);

  useEffect(() => {
    let alive = true;

    fetch(`/api/containers/${id}`)
      .then(async (res) => {
        if (!res.ok) throw new Error(await res.text());
        return (await res.json()) as ContainerDetail;
      })
      .then((data) => {
        if (alive) setDetail(data);
      })
      .catch((err) => {
        if (alive) setError(String(err));
      });

    return () => {
      alive = false;
    };
  }, [id]);

  const loadLogs = async () => {
    setLoadingLogs(true);
    setLogsError(null);
    try {
      const res = await fetch(`/api/containers/${id}/logs?tail=200`);
      if (!res.ok) throw new Error(await res.text());
      setLogs(await res.text());
    } catch (err) {
      setLogsError(String(err));
    } finally {
      setLoadingLogs(false);
    }
  };

  useEffect(() => {
    if (tab === "logs") {
      void loadLogs();
    }
  }, [tab, id]);

  const ports = detail
    ? Object.entries(detail.ports)
        .filter(([, bindings]) => bindings && bindings.length > 0)
        .map(([containerPort, bindings]) => ({
          containerPort,
          host: bindings?.[0]?.HostPort ?? "—",
        }))
    : [];

  const healthClass =
    detail?.health === "healthy"
      ? "healthy"
      : detail?.health === "unhealthy"
        ? "unhealthy"
        : "unknown";

  return (
    <aside className="detail-panel">
      <div className="detail-head">
        <div className="detail-title">
          <Box size={16} />
          <span>{detail?.name ?? "loading..."}</span>
        </div>
        <button className="icon-button" onClick={onClose} aria-label="close">
          <X size={16} />
        </button>
      </div>

      <div className="tabs">
        <button
          className={`tab${tab === "details" ? " active" : ""}`}
          onClick={() => setTab("details")}
        >
          details
        </button>
        <button
          className={`tab${tab === "logs" ? " active" : ""}`}
          onClick={() => setTab("logs")}
        >
          logs
        </button>
      </div>

      {error && <p className="detail-error">{error}</p>}

      {tab === "details" && detail && (
        <>
          <div className="detail-badges">
            <span className={`badge ${healthClass}`}>{detail.health}</span>
            <span className="badge muted">{detail.status}</span>
          </div>

          {blast && blast.count > 0 && (
            <div className="blast-box">
              <div className="blast-head">
                <Crosshair size={13} />
                blast radius: {blast.count} service
                {blast.count === 1 ? "" : "s"}
              </div>
              <div className="blast-list">{blast.labels.join(", ")}</div>
            </div>
          )}

          <div className="detail-section">
            <div className="section-label">
              <Globe size={12} /> image
            </div>
            <div className="mono">{detail.image}</div>
          </div>

          <div className="detail-section">
            <div className="section-label">
              <Clock size={12} /> started
            </div>
            <div className="mono">
              {new Date(detail.startedAt).toLocaleString()}
            </div>
          </div>

          <div className="detail-section">
            <div className="section-label">ports</div>
            {ports.length === 0 ? (
              <div className="muted-text">no published ports</div>
            ) : (
              <div className="port-grid">
                {ports.map((p) => (
                  <div className="port-row" key={p.containerPort}>
                    <span className="mono">{p.containerPort}</span>
                    <span className="arrow">→</span>
                    <span className="mono">{p.host}</span>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="detail-section">
            <div className="section-label">environment</div>
            <div className="code-block">
              {detail.env.length === 0 ? (
                <div className="muted-text">no environment variables</div>
              ) : (
                detail.env.map((item) => {
                  const [key, ...rest] = item.split("=");
                  return (
                    <div className="env-row" key={key}>
                      <span className="env-key">{key}</span>
                      <span className="env-value">{rest.join("=")}</span>
                    </div>
                  );
                })
              )}
            </div>
          </div>

          <div className="detail-section">
            <div className="section-label">compose labels</div>
            <div className="code-block">
              {Object.entries(detail.labels)
                .filter(([key]) => key.startsWith("com.docker.compose"))
                .map(([key, value]) => (
                  <div className="env-row" key={key}>
                    <span className="env-key">
                      {key.replace("com.docker.compose.", "")}
                    </span>
                    <span className="env-value">{value}</span>
                  </div>
                ))}
            </div>
          </div>
        </>
      )}

      {tab === "logs" && (
        <>
          <div className="logs-head">
            <span className="section-label">
              <ScrollText size={12} /> last 200 lines
            </span>
            <button
              className="icon-button"
              onClick={() => void loadLogs()}
              disabled={loadingLogs}
              title="Refresh logs"
            >
              <RefreshCw size={14} className={loadingLogs ? "spin" : ""} />
            </button>
          </div>
          {logsError && <p className="detail-error">{logsError}</p>}
          <pre className="logs-block">{logs || "loading..."}</pre>
        </>
      )}
    </aside>
  );
}
