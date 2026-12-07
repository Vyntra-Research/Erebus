import { EventId, type OrchestrationThreadActivity } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { foldSwarmActivities } from "./swarmRuntime.ts";

const activity = (
  kind: string,
  payload: unknown,
  createdAt = "2026-12-06T12:00:00.000Z",
): OrchestrationThreadActivity => ({
  id: EventId.make(`event-${kind}-${createdAt}`),
  tone: "info",
  kind,
  summary: kind,
  payload,
  turnId: null,
  createdAt,
});

describe("foldSwarmActivities", () => {
  it("builds a batch, updates an explorer after delivery, then clears it after collect", () => {
    const batches = foldSwarmActivities([
      activity("swarm.batch.started", {
        batchId: "batch-1",
        instruction: "Map the surface",
        status: "active",
        createdAt: "2026-12-06T12:00:00.000Z",
        updatedAt: "2026-12-06T12:00:00.000Z",
        tasks: 2,
        pendingTasks: 0,
        pendingDeliveries: 0,
        agents: [
          {
            agentId: "agent-1",
            name: "Aster-01",
            status: "running",
            taskId: "task-1",
            taskTitle: "Task A",
            taskStatus: "assigned",
            deliveryStatus: null,
            collected: false,
            lastError: null,
          },
          {
            agentId: "agent-2",
            name: "Boreal-02",
            status: "running",
            taskId: "task-2",
            taskTitle: "Task B",
            taskStatus: "assigned",
            deliveryStatus: null,
            collected: false,
            lastError: null,
          },
        ],
      }),
      activity(
        "swarm.agent.delivered",
        {
          batchId: "batch-1",
          agentId: "agent-1",
          taskId: "task-1",
          taskTitle: "Task A",
          status: "completed",
        },
        "2026-12-06T12:01:00.000Z",
      ),
      activity(
        "swarm.agent.collected",
        { batchId: "batch-1", agentId: "agent-1", taskId: "task-1" },
        "2026-12-06T12:02:00.000Z",
      ),
    ]);

    expect(batches).toHaveLength(1);
    expect(batches[0]?.pendingDeliveries).toBe(0);
    expect(batches[0]?.agents.find((agent) => agent.id === "agent-1")).toMatchObject({
      status: "delivered",
      deliveryStatus: "completed",
      taskTitle: "Task A",
      collected: true,
    });
    expect(batches[0]?.agents.find((agent) => agent.id === "agent-2")).toMatchObject({
      status: "running",
      deliveryStatus: null,
    });
  });

  it("removes a batch from the panel when it is closed", () => {
    const batches = foldSwarmActivities([
      activity("swarm.batch.started", {
        batchId: "batch-2",
        instruction: "Abandoned batch",
        status: "active",
        createdAt: "2026-12-06T12:00:00.000Z",
        updatedAt: "2026-12-06T12:00:00.000Z",
        tasks: 2,
        pendingTasks: 2,
        pendingDeliveries: 0,
        agents: [],
      }),
      activity(
        "swarm.batch.closed",
        { batchId: "batch-2", releasedAgents: 0, interruptedTasks: 2 },
        "2026-12-06T12:01:00.000Z",
      ),
    ]);

    expect(batches).toHaveLength(0);
  });
});
