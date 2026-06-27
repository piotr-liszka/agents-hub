/**
 * In-process event bus contract shared by the API's emitters (RunService,
 * WorkflowService) and the realtime WS gateway.
 *
 * This module is the single source of truth for:
 *  - the EventEmitter2 event NAMES the server emits on, and
 *  - the payload shapes carried on each of those events.
 *
 * The string VALUES below double as the WebSocket frame `channel` labels the
 * web client matches on, so they are part of the wire contract and MUST NOT
 * change ('run.event' / 'run.status' / 'workflow.status').
 *
 * Lives in `@agents-hub/shared` on purpose — both the API and (potentially)
 * the web client reference these constants/types. It MUST NOT import typeorm
 * or nestjs; the run/workflow payload shapes are therefore left generic so the
 * server can bind its concrete entity types at the emit/consume site.
 */

import type { AgentEvent } from './agent-events';
import type { RunStatus } from './run';
import type { WorkflowRunStatus } from './workflow';

/** Event name + WS channel for a live agent event relayed to subscribers. */
export const RUN_EVENT = 'run.event';
/** Event name + WS channel for a run status transition. */
export const RUN_STATUS = 'run.status';
/** Event name + WS channel for a workflow-run status transition. */
export const WORKFLOW_STATUS = 'workflow.status';

/** Payload pushed on the {@link RUN_EVENT} bus channel. */
export interface RunEventBusMessage {
  runId: string;
  event: AgentEvent;
}

/**
 * Payload pushed on the {@link RUN_STATUS} bus channel. Generic over the run
 * shape so the API can carry its `Run` entity while shared stays typeorm-free.
 */
export interface RunStatusBusMessage<TRun = unknown> {
  runId: string;
  status: RunStatus;
  run: TRun;
}

/**
 * Payload pushed on the {@link WORKFLOW_STATUS} bus channel. Generic over the
 * workflow-run shape for the same reason as {@link RunStatusBusMessage}.
 */
export interface WorkflowStatusBusMessage<TWorkflowRun = unknown> {
  workflowRunId: string;
  status: WorkflowRunStatus;
  workflowRun: TWorkflowRun;
}
