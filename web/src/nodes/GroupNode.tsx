import type { NodeProps } from "@xyflow/react";

export type GroupNodeData = {
  label: string;
  count: number;
  color: string;
};

export function GroupNode({ data }: NodeProps) {
  const group = data as GroupNodeData;

  return (
    <div
      className="group-box"
      style={{ borderColor: `${group.color}55` }}
    >
      <div className="group-header" style={{ color: group.color }}>
        <span className="group-dot" style={{ background: group.color }} />
        <span>{group.label}</span>
        <span className="group-count">{group.count}</span>
      </div>
    </div>
  );
}
