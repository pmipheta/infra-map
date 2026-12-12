import { useEffect, useState } from "react";
import { Box, Clock, Globe, X } from "lucide-react";
import type { ContainerDetail } from "./types";

export function DetailPanel({
  id,
  onClose,
}: {
  id: string;
  onClose: () => void;
}) {
  const [detail, setDetail] = useState<ContainerDetail | null>(null);
  const [error, setError] = useState<string | null>(null);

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

      {error && <p className="detail-error">{error}</p>}

      {detail && (
        <>
          <div className="detail-badges">
            <span className={`badge ${healthClass}`}>{detail.health}</span>
            <span className="badge muted">{detail.status}</span>
          </div>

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
            <div className="mono">{detail.startedAt}</div>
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
    </aside>
  );
}
