import { useEffect, useState } from "react";
import { Camera, Clock, GitCompare, RefreshCw, X } from "lucide-react";
import type { GraphDiff, SnapshotMeta } from "./types";

export function SnapshotPanel({
  onClose,
  onDiffChange,
}: {
  onClose: () => void;
  onDiffChange: (diff: GraphDiff | null) => void;
}) {
  const [snapshots, setSnapshots] = useState<SnapshotMeta[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [diff, setDiff] = useState<GraphDiff | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = async () => {
    try {
      const res = await fetch("/api/snapshots");
      if (!res.ok) throw new Error(await res.text());
      setSnapshots((await res.json()) as SnapshotMeta[]);
    } catch (err) {
      setError(String(err));
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const capture = async () => {
    setBusy(true);
    try {
      await fetch("/api/snapshots", { method: "POST" });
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

  const clear = () => {
    setSelected(null);
    setDiff(null);
    onDiffChange(null);
  };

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
          <button
            className="icon-button"
            onClick={capture}
            disabled={busy}
            title="Capture snapshot now"
          >
            {busy ? <RefreshCw size={15} className="spin" /> : <Camera size={15} />}
          </button>
          <button className="icon-button" onClick={onClose} title="Close">
            <X size={15} />
          </button>
        </div>
      </div>

      {error && <p className="detail-error">{error}</p>}

      <div className="history-list">
        {snapshots.length === 0 && (
          <div className="muted-text">no snapshots yet — capture one</div>
        )}
        {snapshots.map((snapshot) => (
          <button
            key={snapshot.id}
            className={`snapshot-item${selected === snapshot.id ? " selected" : ""}`}
            onClick={() => compare(snapshot.id)}
          >
            <div className="snapshot-time">
              {new Date(snapshot.createdAt).toLocaleString()}
            </div>
            <div className="snapshot-meta">
              {snapshot.nodes} nodes · {snapshot.edges} edges
            </div>
          </button>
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

          <DiffList title="added nodes" items={added.map((n) => n.label)} tone="added" />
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
