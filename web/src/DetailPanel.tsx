import { useEffect, useState } from "react";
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
          host: bindings?.[0]?.HostPort ?? "-",
        }))
    : [];

  return (
    <aside
      style={{
        position: "absolute",
        top: 56,
        right: 0,
        bottom: 0,
        width: 380,
        background: "#0b1220",
        borderLeft: "1px solid #1e293b",
        padding: 18,
        overflow: "auto",
        color: "#e2e8f0",
        fontFamily: "system-ui, sans-serif",
        zIndex: 10,
      }}
    >
      <div style={{ display: "flex", justifyContent: "space-between", gap: 12 }}>
        <strong style={{ fontSize: 16 }}>{detail?.name ?? "loading..."}</strong>
        <button
          onClick={onClose}
          style={{
            background: "#1e293b",
            color: "#e2e8f0",
            border: 0,
            borderRadius: 6,
            padding: "4px 10px",
            cursor: "pointer",
          }}
        >
          close
        </button>
      </div>

      {error && <p style={{ color: "#f87171", fontSize: 12 }}>{error}</p>}

      {detail && (
        <>
          <Row label="Image" value={detail.image} />
          <Row label="Status" value={`${detail.status} · ${detail.health}`} />
          <Row label="Started" value={detail.startedAt} />

          <Section title="Ports">
            {ports.length === 0 ? (
              <Muted>ไม่มี published port</Muted>
            ) : (
              ports.map((p) => (
                <Row
                  key={p.containerPort}
                  label={p.containerPort}
                  value={`host ${p.host}`}
                />
              ))
            )}
          </Section>

          <Section title="Environment (masked)">
            {detail.env.length === 0 ? (
              <Muted>ไม่มี env</Muted>
            ) : (
              detail.env.map((item) => {
                const [key, ...rest] = item.split("=");
                return (
                  <div key={key} style={mono}>
                    <span style={{ color: "#7dd3fc" }}>{key}</span>
                    {"="}
                    {rest.join("=")}
                  </div>
                );
              })
            )}
          </Section>

          <Section title="Labels">
            {Object.entries(detail.labels)
              .filter(([key]) => key.startsWith("com.docker.compose"))
              .map(([key, value]) => (
                <div key={key} style={mono}>
                  <span style={{ color: "#94a3b8" }}>
                    {key.replace("com.docker.compose.", "")}
                  </span>
                  {" = "}
                  {value}
                </div>
              ))}
          </Section>
        </>
      )}
    </aside>
  );
}

const mono: React.CSSProperties = {
  fontSize: 11,
  lineHeight: 1.5,
  wordBreak: "break-all",
  color: "#cbd5e1",
};

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div style={{ display: "flex", gap: 12, marginTop: 10, fontSize: 12 }}>
      <span style={{ color: "#94a3b8", minWidth: 70 }}>{label}</span>
      <span style={{ wordBreak: "break-all" }}>{value}</span>
    </div>
  );
}

function Section({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <div style={{ marginTop: 20 }}>
      <div
        style={{
          fontSize: 12,
          fontWeight: 700,
          color: "#e2e8f0",
          marginBottom: 6,
          borderBottom: "1px solid #1e293b",
          paddingBottom: 4,
        }}
      >
        {title}
      </div>
      {children}
    </div>
  );
}

function Muted({ children }: { children: React.ReactNode }) {
  return (
    <div style={{ fontSize: 12, color: "#64748b" }}>{children}</div>
  );
}
