import type { OrchestrationThreadActivity } from "@t3tools/contracts";

export type SwarmAgentViewStatus =
  | "preparing"
  | "running"
  | "idle"
  | "delivered"
  | "crashed"
  | "blocked"
  | "released";

export interface SwarmAgentView {
  readonly id: string;
  readonly name: string;
  readonly status: SwarmAgentViewStatus;
  readonly taskId: string | null;
  readonly taskTitle: string | null;
  readonly taskStatus: string | null;
  readonly deliveryStatus: string | null;
  readonly collected: boolean;
  readonly lastError: string | null;
}

export interface SwarmBatchView {
  readonly id: string;
  readonly instruction: string;
  readonly status: "active" | "closed";
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly taskCount: number;
  readonly pendingTasks: number;
  readonly pendingDeliveries: number;
  readonly agents: ReadonlyArray<SwarmAgentView>;
}

interface SwarmBatchPayload {
  readonly batchId?: unknown;
  readonly agentId?: unknown;
  readonly taskId?: unknown;
  readonly taskTitle?: unknown;
  readonly instruction?: unknown;
  readonly status?: unknown;
  readonly createdAt?: unknown;
  readonly updatedAt?: unknown;
  readonly tasks?: unknown;
  readonly pendingTasks?: unknown;
  readonly pendingDeliveries?: unknown;
  readonly agents?: unknown;
}

function asString(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : null;
}

function asNumber(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : 0;
}

function asAgent(value: unknown): SwarmAgentView | null {
  if (typeof value !== "object" || value === null) return null;
  const record = value as Record<string, unknown>;
  const id = asString(record.agentId);
  if (!id) return null;
  const rawStatus = asString(record.status);
  const status: SwarmAgentViewStatus =
    rawStatus === "running" ||
    rawStatus === "idle" ||
    rawStatus === "delivered" ||
    rawStatus === "crashed" ||
    rawStatus === "blocked" ||
    rawStatus === "released"
      ? rawStatus
      : "preparing";
  return {
    id,
    name: asString(record.name) ?? "Explorer",
    status,
    taskId: asString(record.taskId),
    taskTitle: asString(record.taskTitle),
    taskStatus: asString(record.taskStatus),
    deliveryStatus: asString(record.deliveryStatus),
    collected: record.collected === true,
    lastError: asString(record.lastError),
  };
}

export function foldSwarmActivities(
  activities: ReadonlyArray<OrchestrationThreadActivity>,
): ReadonlyArray<SwarmBatchView> {
  const batches = new Map<string, SwarmBatchView>();
  for (const activity of activities) {
    if (typeof activity.payload !== "object" || activity.payload === null) continue;
    const payload = activity.payload as SwarmBatchPayload;
    const batchId = asString(payload.batchId);
    if (!batchId) continue;

    if (activity.kind === "swarm.batch.started") {
      const agents = Array.isArray(payload.agents)
        ? payload.agents.map(asAgent).filter((agent): agent is SwarmAgentView => agent !== null)
        : [];
      const tasks = Array.isArray(payload.tasks) ? payload.tasks.length : asNumber(payload.tasks);
      batches.set(batchId, {
        id: batchId,
        instruction: asString(payload.instruction) ?? "",
        status: payload.status === "closed" ? "closed" : "active",
        createdAt: asString(payload.createdAt) ?? activity.createdAt,
        updatedAt: asString(payload.updatedAt) ?? activity.createdAt,
        taskCount: tasks,
        pendingTasks: asNumber(payload.pendingTasks),
        pendingDeliveries: asNumber(payload.pendingDeliveries),
        agents,
      });
      continue;
    }

    if (activity.kind === "swarm.batch.closed") {
      batches.delete(batchId);
      continue;
    }

    if (activity.kind === "swarm.agent.delivered") {
      const batch = batches.get(batchId);
      if (!batch) continue;
      const agentId = asString(payload.agentId);
      if (!agentId) continue;
      const agents = batch.agents.map((agent) => {
        if (agent.id !== agentId) return agent;
        return {
          ...agent,
          status: "delivered" as const,
          taskId: asString(payload.taskId) ?? agent.taskId,
          taskTitle: asString(payload.taskTitle) ?? agent.taskTitle,
          deliveryStatus: asString(payload.status) ?? agent.deliveryStatus,
          collected: false,
        };
      });
      batches.set(batchId, {
        ...batch,
        agents,
        pendingDeliveries: agents.filter(
          (agent) => agent.deliveryStatus !== null && !agent.collected,
        ).length,
        updatedAt: activity.createdAt,
      });
      continue;
    }

    if (activity.kind === "swarm.agent.collected") {
      const batch = batches.get(batchId);
      if (!batch) continue;
      const agentId = asString(payload.agentId);
      if (!agentId) continue;
      const agents = batch.agents.map((agent) =>
        agent.id === agentId ? { ...agent, collected: true } : agent,
      );
      batches.set(batchId, {
        ...batch,
        agents,
        pendingDeliveries: agents.filter(
          (agent) => agent.deliveryStatus !== null && !agent.collected,
        ).length,
        updatedAt: activity.createdAt,
      });
    }
  }
  return [...batches.values()].sort((left, right) => right.updatedAt.localeCompare(left.updatedAt));
}
