import type { OperationStageStatus } from "@t3tools/contracts";
import { Handle, Position, type Node, type NodeProps } from "@xyflow/react";
import {
  CheckIcon,
  CircleAlertIcon,
  CrosshairIcon,
  FileTextIcon,
  LayersIcon,
  LoaderCircleIcon,
  LockIcon,
  RadarIcon,
  SearchIcon,
  ShieldCheckIcon,
  TargetIcon,
  TerminalIcon,
  XIcon,
} from "lucide-react";

const STAGE_ICONS = [
  TargetIcon,
  CrosshairIcon,
  RadarIcon,
  SearchIcon,
  ShieldCheckIcon,
  TerminalIcon,
  FileTextIcon,
  LayersIcon,
] as const;

export interface OperationStageNodeData extends Record<string, unknown> {
  readonly stageIndex: number;
  readonly title: string;
  readonly gate: boolean;
  readonly accent: string;
  readonly status?: OperationStageStatus;
}

export type OperationStageFlowNode = Node<OperationStageNodeData, "operationStage">;

function StageStatusMark({ status }: { readonly status: OperationStageStatus | undefined }) {
  if (status === "delivered") {
    return (
      <CheckIcon
        aria-label="Delivered"
        className="ml-auto size-3.5 shrink-0 text-emerald-500 dark:text-emerald-400"
        strokeWidth={2.5}
      />
    );
  }
  if (status === "active") {
    return (
      <LoaderCircleIcon
        aria-label="Active stage"
        className="ml-auto size-3.5 shrink-0 animate-spin text-amber-500 dark:text-amber-400"
      />
    );
  }
  if (status === "blocked") {
    return (
      <CircleAlertIcon
        aria-label="Blocked"
        className="ml-auto size-3.5 shrink-0 text-orange-500 dark:text-orange-400"
      />
    );
  }
  if (status === "failed") {
    return (
      <XIcon
        aria-label="Failed"
        className="ml-auto size-3.5 shrink-0 text-red-500 dark:text-red-400"
        strokeWidth={2.5}
      />
    );
  }
  if (status === "skipped") {
    return (
      <span className="ml-auto shrink-0 text-[9px] uppercase tracking-wide text-muted-foreground">
        Skipped
      </span>
    );
  }
  return null;
}

export function OperationStageNode({ data }: NodeProps<OperationStageFlowNode>) {
  const iconIndex =
    ((data.stageIndex % STAGE_ICONS.length) + STAGE_ICONS.length) % STAGE_ICONS.length;
  const Icon = STAGE_ICONS[iconIndex] ?? TargetIcon;

  return (
    <div
      className="operation-stage-node relative flex w-[212px] items-center gap-2.5 rounded-[14px] border bg-card py-2.5 pl-3 pr-2.5 text-card-foreground"
      data-stage-status={data.status ?? "idle"}
    >
      <Handle isConnectable={false} position={Position.Left} type="target" />
      <span
        aria-hidden="true"
        className="absolute bottom-2 left-0 top-2 w-[3px] rounded-r-full"
        style={{ backgroundColor: data.accent }}
      />
      <span
        aria-hidden="true"
        className="flex size-7 shrink-0 items-center justify-center rounded-full"
        style={{
          backgroundColor: `color-mix(in srgb, ${data.accent} 17%, transparent)`,
          color: data.accent,
        }}
      >
        <Icon className="size-3.5" strokeWidth={1.85} />
      </span>
      <div className="min-w-0 flex-1">
        <div className="truncate text-[13px] font-medium leading-4 text-foreground">
          {data.title.trim() || "Untitled stage"}
        </div>
        <div className="mt-0.5 flex items-center gap-1 text-[10px] leading-3 text-muted-foreground">
          <span className="tabular-nums">Stage {data.stageIndex + 1}</span>
          {data.gate ? (
            <>
              <span aria-hidden="true">·</span>
              <LockIcon className="size-2.5" strokeWidth={2} />
              <span>Gate</span>
            </>
          ) : null}
        </div>
      </div>
      <StageStatusMark status={data.status} />
      <Handle isConnectable={false} position={Position.Right} type="source" />
    </div>
  );
}
