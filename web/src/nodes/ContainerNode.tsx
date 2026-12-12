import { Handle, Position, type NodeProps } from "@xyflow/react";
import { Box, Database, Globe, Server, Zap } from "lucide-react";

export type ContainerNodeData = {
  label: string;
  image: string;
  status: string;
  health: "healthy" | "unhealthy" | "starting" | "unknown";
  group: string;
  diff?: "added" | "changed";
  blast?: "origin" | "affected";
  metrics?: { cpu: number; memory: number; limit: number };
};

function iconFor(image: string) {
  const name = image.toLowerCase();
  if (name.includes("postgres") || name.includes("mysql")) return Database;
  if (name.includes("redis") || name.includes("memcached")) return Zap;
  if (name.includes("traefik") || name.includes("nginx")) return Globe;
  if (name.includes("whoami") || name.includes("httpd")) return Server;
  return Box;
}

export function ContainerNode({ data, selected }: NodeProps) {
  const node = data as ContainerNodeData;
  const Icon = iconFor(node.image);

  return (
    <div
      className={`node-card health-${node.health}${selected ? " selected" : ""}${
        node.diff ? ` diff-${node.diff}` : ""
      }${node.blast ? ` blast-${node.blast}` : ""}`}
    >
      <Handle type="target" position={Position.Left} className="rf-handle" />

      {node.diff && (
        <span className={`diff-badge ${node.diff}`}>
          {node.diff === "added" ? "+ new" : "~ changed"}
        </span>
      )}

      <div className="node-icon">
        <Icon size={18} strokeWidth={2} />
      </div>

      <div className="node-body">
        <div className="node-title">{node.label}</div>
        <div className="node-image">{node.image}</div>
        <div className="node-meta">
          <span className={`status-dot ${node.health}`} />
          <span>{node.status}</span>
          <span className="meta-sep">·</span>
          <span>{node.health}</span>
        </div>

        {node.metrics && (
          <div className="node-metrics">
            <span>CPU {node.metrics.cpu.toFixed(1)}%</span>
            <span>
              MEM{" "}
              {node.metrics.limit > 0
                ? Math.round((node.metrics.memory / node.metrics.limit) * 100)
                : 0}
              %
            </span>
          </div>
        )}
      </div>

      <Handle type="source" position={Position.Right} className="rf-handle" />
    </div>
  );
}
