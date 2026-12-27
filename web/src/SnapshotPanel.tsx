import { useEffect, useState } from "react";
import {
  Camera,
  Clock,
  Eye,
  GitCompare,
  Pin,
  RefreshCw,
  X,
} from "lucide-react";
import { adminFetch } from "./auth";
import type {
  Deployment,
  GraphDiff,
  SnapshotMeta,
  ViewingSnapshot,
} from "./types";

export function SnapshotPanel({
  onClose,
  onDiffChange,
  onView,
  isAdmin,
  token,
  onAuthExpired,
}: {
  onClose: () => void;
  onDiffChange: (diff: GraphDiff | null) => void;
  onView: (snapshot: ViewingSnapshot | null) => void;
  isAdmin: boolean;
  token: string;
  onAuthExpired: () => void;
}) {
  const [snapshots, setSnapshots] = useState<SnapshotMeta[]>([]);
  const [deployments, setDeployments] = useState<Deployment[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [diff, setDiff] = useState<GraphDiff | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [slider, setSlider] = useState(0);

  const load = async () => {
    try {
      const [snapshotRes, deploymentRes] = await Promise.all([
        fetch("/api/snapshots"),
        fetch("/api/deployments"),
      ]);
      if (!snapshotRes.ok) throw new Error(await snapshotRes.text());
      if (!deploymentRes.ok) throw new Error(await deploymentRes.text());
      setSnapshots((await snapshotRes.json()) as SnapshotMeta[]);
      setDeployments((await deploymentRes.json()) as Deployment[]);
    } catch (err) {
      setError(String(err));
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const capture = async () => {
    if (!isAdmin) return;
    setBusy(true);
    setError(null);
    try {
      const res = await adminFetch(token, "/api/snapshots", { method: "POST" });
      if (res.status === 401) { onAuthExpired(); throw new Error("Admin session expired. Sign in again."); }
      if (!res.ok) throw new Error(await res.text());
      await load();
    } catch (err) {
      setError(String(err));
    } finally {
      setBusy(false);
    }
  };

  const pinBaseline = async () => {
    if (!isAdmin) return;
    setBusy(true);
    setError(null);
    try {
      const res = await adminFetch(token, "/api/baseline", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{}",
      });
      if (res.status === 401) { onAuthExpired(); throw new Error("Admin session expired. Sign in again."); }
      if (!res.ok) throw new Error(await res.text());
      await load();
    } catch (err) {
      setError(String(err));
    } finally {
      setBusy(false);
    }
  };

  const compare = async (id: string) => {
    setSelected(id);
    setError(null);
    try {
      const res = await fetch(`/api/diff?from=${id}`);
      if (!res.ok) throw new Error(await res.text());
      const data = (await res.json()) as GraphDiff;
      setDiff(data);
      onDiffChange(data);
    } catch (err) {
      setError(String(err));
    }
  };

  const view = async (meta: SnapshotMeta, index?: number) => {
    if (index !== undefined) setSlider(index);
    try {
      const res = await fetch(`/api/snapshots/${meta.id}`);
      if (!res.ok) throw new Error(await res.text());
      const data = (await res.json()) as {
        id: string;
        createdAt: string;
        graph: ViewingSnapshot["graph"];
      };
      onView({ id: data.id, createdAt: data.createdAt, graph: data.graph });
    } catch (err) {
      setError(String(err));
    }
  };

  const clear = () => {
    setSelected(null);
    setDiff(null);
    onDiffChange(null);
  };

  const deployBySnapshot = new Map(
    deployments.map((deployment) => [deployment.snapshotId, deployment]),
  );

  const added = diff?.diff.nodes.added ?? [];
  const removed = diff?.diff.nodes.removed ?? [];
  const changed = diff?.diff.nodes.changed ?? [];
  const edgesAdded = diff?.diff.edges.added ?? [];
  const edgesRemoved = diff?.diff.edges.removed ?? [];

  return (
    <aside className="history-panel">
      <div className="history-head">
        <div className="history-title">
          <Clock size={16} />
          <span>history</span>
        </div>
        <div className="history-actions">
          {isAdmin && (
            <>
              <button
                className="icon-button"
                onClick={pinBaseline}
                disabled={busy}
                title="Pin current as baseline"
                aria-label="Pin current as baseline"
              >
                <Pin size={15} aria-hidden="true" />
              </button>
              <button
                className="icon-button"
                onClick={capture}
                disabled={busy}
                title="Capture snapshot now"
                aria-label="Capture snapshot now"
              >
                {busy ? <RefreshCw size={15} className="spin" aria-hidden="true" /> : <Camera size={15} aria-hidden="true" />}
              </button>
            </>
          )}
          <button className="icon-button" onClick={onClose} title="Close">
            <X size={15} />
          </button>
        </div>
      </div>

      <p className={`history-access ${isAdmin ? "admin" : "readonly"}`}>
        {isAdmin ? "Admin mode: snapshot capture and baseline pinning are enabled." : "Read-only history. Admin sign in is required to capture snapshots or pin a baseline."}
      </p>

      {snapshots.length > 1 && (
        <div className="time-slider">
          <input
            type="range"
            min={0}
            max={snapshots.length - 1}
            value={Math.min(slider, snapshots.length - 1)}
            onChange={(event) => {
              const index = Number(event.target.value);
              setSlider(index);
              void view(snapshots[index], index);
            }}
          />
          <div className="time-labels">
            <span>newest</span>
            <span>oldest</span>
          </div>
        </div>
      )}

      {error && <p className="detail-error">{error}</p>}

      <div className="history-list">
        {snapshots.length === 0 && (
          <div className="muted-text">no snapshots yet — capture one</div>
        )}
        {snapshots.map((snapshot, index) => (
          <div
            key={snapshot.id}
            className={`snapshot-item${selected === snapshot.id ? " selected" : ""}`}
          >
            <button className="snapshot-main" onClick={() => compare(snapshot.id)}>
              <div className="snapshot-time">
                {new Date(snapshot.createdAt).toLocaleString()}
              </div>
              <div className="snapshot-meta">
                {snapshot.nodes} nodes · {snapshot.edges} edges
              </div>
              {deployBySnapshot.get(snapshot.id) && (
                <div className="deploy-badge">
                  deploy{" "}
                  {deployBySnapshot.get(snapshot.id)!.sha.slice(0, 7)}
                </div>
              )}
            </button>
            <button
              className="snapshot-view"
              title="View snapshot"
              onClick={() => void view(snapshot, index)}
            >
              <Eye size={13} />
            </button>
          </div>
        ))}
      </div>

      {diff && (
        <div className="diff-box">
          <div className="diff-head">
            <GitCompare size={14} />
            <span>vs current</span>
            <button className="link-button" onClick={clear}>
              clear
            </button>
          </div>

          <div className="diff-chips">
            <span className="diff-chip added">+{added.length}</span>
            <span className="diff-chip removed">-{removed.length}</span>
            <span className="diff-chip changed">~{changed.length}</span>
            <span className="diff-chip edges">
              edges +{edgesAdded.length}/-{edgesRemoved.length}
            </span>
          </div>

          <DiffList
            title="added nodes"
            items={added.map((n) => n.label)}
            tone="added"
          />
          <DiffList
            title="removed nodes"
            items={removed.map((n) => n.label)}
            tone="removed"
          />
          <DiffList
            title="changed"
            items={changed.map(
              (n) => `${n.label}: ${n.before.health} → ${n.after.health}`,
            )}
            tone="changed"
          />
        </div>
      )}
    </aside>
  );
}

function DiffList({
  title,
  items,
  tone,
}: {
  title: string;
  items: string[];
  tone: "added" | "removed" | "changed";
}) {
  if (items.length === 0) return null;
  return (
    <div className="diff-list">
      <div className="section-label">{title}</div>
      {items.map((item) => (
        <div key={item} className={`diff-row ${tone}`}>
          {item}
        </div>
      ))}
    </div>
  );
}
