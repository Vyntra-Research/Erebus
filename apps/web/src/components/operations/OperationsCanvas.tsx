import "@xyflow/react/dist/style.css";
import "./operationsCanvas.css";

import type { OperationStageStatus, PipelineStageDefinition } from "@t3tools/contracts";
import {
  Background,
  BackgroundVariant,
  MiniMap,
  Panel,
  ReactFlow,
  useNodesState,
  type Edge,
  type Node,
  type NodeTypes,
  type ReactFlowInstance,
} from "@xyflow/react";
import { Maximize2Icon, MinusIcon, PlusIcon } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, type ReactNode } from "react";

import { cn } from "~/lib/utils";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import {
  OperationStageNode,
  type OperationStageFlowNode,
  type OperationStageNodeData,
} from "./OperationStageNode";
import { operationStageAccent } from "./stageTheme";

const NODE_WIDTH = 212;
const NODE_HEIGHT = 52;
const NODE_STEP_X = NODE_WIDTH + 44;
const ARRANGE_Y = 0;
const FIT_VIEW_OPTIONS = { padding: 0.26, duration: 220, maxZoom: 1 } as const;

const nodeTypes = {
  operationStage: OperationStageNode,
} satisfies NodeTypes;

function autoPosition(index: number): { x: number; y: number } {
  return { x: index * NODE_STEP_X, y: ARRANGE_Y };
}

function buildNodeData(
  stage: PipelineStageDefinition,
  index: number,
  status: OperationStageStatus | undefined,
): OperationStageNodeData {
  return {
    stageIndex: index,
    title: stage.title,
    gate: stage.blockBeforeStart,
    accent: operationStageAccent(index),
    ...(status ? { status } : {}),
  };
}

function nodeDataEquals(left: OperationStageNodeData, right: OperationStageNodeData): boolean {
  return (
    left.stageIndex === right.stageIndex &&
    left.title === right.title &&
    left.gate === right.gate &&
    left.accent === right.accent &&
    left.status === right.status
  );
}

function buildNode(
  stage: PipelineStageDefinition,
  index: number,
  position: { x: number; y: number },
  selected: boolean,
  status: OperationStageStatus | undefined,
): OperationStageFlowNode {
  return {
    id: stage.id,
    type: "operationStage",
    position,
    initialWidth: NODE_WIDTH,
    initialHeight: NODE_HEIGHT,
    selected,
    data: buildNodeData(stage, index, status),
  };
}

function minimapNodeColor(node: Node): string {
  const data = node.data as OperationStageNodeData;
  const status = data.status;
  if (status === "delivered") return "#34d399";
  if (status === "active") return "#fbbf24";
  if (status === "blocked") return "#fb923c";
  if (status === "failed") return "#f87171";
  if (status === "skipped") return "#6b7280";
  return data.accent;
}

function ZoomButton({
  label,
  onClick,
  className,
  children,
}: {
  readonly label: string;
  readonly onClick: () => void;
  readonly className?: string;
  readonly children: ReactNode;
}) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <button
            aria-label={label}
            className={cn(
              "flex size-7 items-center justify-center text-muted-foreground transition-colors hover:bg-foreground/8 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/50",
              className,
            )}
            onClick={onClick}
            type="button"
          >
            {children}
          </button>
        }
      />
      <TooltipPopup side="right">{label}</TooltipPopup>
    </Tooltip>
  );
}

export interface OperationsCanvasProps {
  readonly stages: readonly PipelineStageDefinition[];
  readonly stageStatuses: Readonly<Record<string, OperationStageStatus>> | null;
  readonly selectedStageId: string | null;
  readonly onSelectStage: (stageId: string | null) => void;
  readonly arrangeNonce: number;
}

export function OperationsCanvas({
  stages,
  stageStatuses,
  selectedStageId,
  onSelectStage,
  arrangeNonce,
}: OperationsCanvasProps) {
  const flowRef = useRef<ReactFlowInstance<OperationStageFlowNode, Edge> | null>(null);
  const [nodes, setNodes, onNodesChange] = useNodesState<OperationStageFlowNode>(
    stages.map((stage, index) =>
      buildNode(
        stage,
        index,
        autoPosition(index),
        stage.id === selectedStageId,
        stageStatuses?.[stage.id],
      ),
    ),
  );

  useEffect(() => {
    setNodes((current) => {
      const existingById = new Map(current.map((node) => [node.id, node]));
      const nextNodes = stages.map((stage, index): OperationStageFlowNode => {
        const existing = existingById.get(stage.id);
        const selected = stage.id === selectedStageId;
        const status = stageStatuses?.[stage.id];
        const data = buildNodeData(stage, index, status);
        if (!existing) {
          return buildNode(stage, index, autoPosition(index), selected, status);
        }
        if (
          existing.type === "operationStage" &&
          existing.selected === selected &&
          nodeDataEquals(existing.data, data)
        ) {
          return existing;
        }
        return {
          ...existing,
          type: "operationStage",
          position: existing.position,
          selected,
          data,
        };
      });
      const unchanged =
        nextNodes.length === current.length &&
        nextNodes.every((node, index) => node === current[index]);
      return unchanged ? current : nextNodes;
    });
  }, [selectedStageId, setNodes, stageStatuses, stages]);

  const edges = useMemo<Edge[]>(() => {
    const nextEdges: Edge[] = [];
    for (let index = 0; index < stages.length - 1; index += 1) {
      const from = stages[index];
      const to = stages[index + 1];
      if (!from || !to) continue;
      const status = stageStatuses?.[from.id];
      const isDelivered = status === "delivered" || status === "skipped";
      const stroke =
        status === "failed"
          ? "#f87171"
          : isDelivered
            ? "#34d399"
            : status === "active" || status === "blocked"
              ? "#fbbf24"
              : "var(--ops-edge)";
      nextEdges.push({
        id: `operation-edge-${from.id}-${to.id}`,
        source: from.id,
        target: to.id,
        selectable: false,
        focusable: false,
        animated: status === "active",
        style: { stroke, strokeWidth: 1.6 },
      });
    }
    return nextEdges;
  }, [stageStatuses, stages]);

  const lastArrangeNonceRef = useRef(arrangeNonce);
  useEffect(() => {
    if (arrangeNonce === lastArrangeNonceRef.current) return;
    lastArrangeNonceRef.current = arrangeNonce;
    setNodes((current) => {
      const existingById = new Map(current.map((node) => [node.id, node]));
      return stages.map((stage, index) => {
        const existing = existingById.get(stage.id);
        const position = autoPosition(index);
        const selected = stage.id === selectedStageId;
        const status = stageStatuses?.[stage.id];
        if (!existing) {
          return buildNode(stage, index, position, selected, status);
        }
        return {
          ...existing,
          type: "operationStage",
          position,
          selected,
          data: buildNodeData(stage, index, status),
        };
      });
    });
    const timer = window.setTimeout(() => {
      void flowRef.current?.fitView({
        padding: FIT_VIEW_OPTIONS.padding,
        duration: 240,
        maxZoom: FIT_VIEW_OPTIONS.maxZoom,
      });
    }, 80);
    return () => window.clearTimeout(timer);
  }, [arrangeNonce, selectedStageId, setNodes, stageStatuses, stages]);

  const previousStageCountRef = useRef(stages.length);
  useEffect(() => {
    const previousCount = previousStageCountRef.current;
    previousStageCountRef.current = stages.length;
    if (stages.length <= previousCount) return;
    const timer = window.setTimeout(() => {
      void flowRef.current?.fitView({
        padding: FIT_VIEW_OPTIONS.padding,
        duration: 240,
        maxZoom: FIT_VIEW_OPTIONS.maxZoom,
      });
    }, 90);
    return () => window.clearTimeout(timer);
  }, [stages.length]);

  const handleInit = useCallback((instance: ReactFlowInstance<OperationStageFlowNode, Edge>) => {
    flowRef.current = instance;
    window.setTimeout(() => {
      if (flowRef.current === instance) {
        void instance.fitView({
          padding: FIT_VIEW_OPTIONS.padding,
          duration: 0,
          maxZoom: FIT_VIEW_OPTIONS.maxZoom,
        });
      }
    }, 60);
  }, []);

  const zoomIn = useCallback(() => {
    void flowRef.current?.zoomIn({ duration: 140 });
  }, []);
  const zoomOut = useCallback(() => {
    void flowRef.current?.zoomOut({ duration: 140 });
  }, []);
  const fitView = useCallback(() => {
    void flowRef.current?.fitView(FIT_VIEW_OPTIONS);
  }, []);

  return (
    <div className="operations-canvas relative h-full w-full">
      <ReactFlow
        deleteKeyCode={null}
        edges={edges}
        edgesFocusable={false}
        edgesReconnectable={false}
        fitView
        fitViewOptions={{
          padding: FIT_VIEW_OPTIONS.padding,
          maxZoom: FIT_VIEW_OPTIONS.maxZoom,
        }}
        maxZoom={1.5}
        minZoom={0.25}
        nodeTypes={nodeTypes}
        nodes={nodes}
        nodesConnectable={false}
        onInit={handleInit}
        onNodeClick={(_event, node) => onSelectStage(node.id)}
        onNodesChange={onNodesChange}
        onPaneClick={() => onSelectStage(null)}
        panOnScroll
        selectionKeyCode={null}
        zoomOnDoubleClick={false}
      >
        <Background gap={22} size={1.5} variant={BackgroundVariant.Dots} />
        <MiniMap
          nodeBorderRadius={5}
          nodeColor={minimapNodeColor}
          nodeStrokeWidth={0}
          pannable
          position="bottom-right"
          zoomable
        />
        <Panel className="m-3" position="bottom-left">
          <div className="flex flex-col overflow-hidden rounded-xl border border-border/70 bg-card/85 shadow-xl backdrop-blur-2xl">
            <ZoomButton label="Zoom in" onClick={zoomIn}>
              <PlusIcon className="size-3.5" />
            </ZoomButton>
            <ZoomButton className="border-t border-border/60" label="Zoom out" onClick={zoomOut}>
              <MinusIcon className="size-3.5" />
            </ZoomButton>
            <ZoomButton className="border-t border-border/60" label="Fit canvas" onClick={fitView}>
              <Maximize2Icon className="size-3.5" />
            </ZoomButton>
          </div>
        </Panel>
      </ReactFlow>
    </div>
  );
}
