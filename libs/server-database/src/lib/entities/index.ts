export { BaseEntity } from './base.entity';
export {
  Settings,
  GUEST_SETTINGS_ID,
  DEFAULT_MERGE_GATE,
  DEFAULT_DENY_GLOBS,
} from './settings.entity';
export { AgentBackend } from './agent-backend.entity';
export { Project } from './project.entity';
export { Run } from './run.entity';
export { RunEvent } from './run-event.entity';
export { Artifact } from './artifact.entity';
export { PermissionProfile } from './permission-profile.entity';
export { Schedule } from './schedule.entity';
export { Workflow } from './workflow.entity';
export { WorkflowRun } from './workflow-run.entity';
export { WorkflowStepRun } from './workflow-step-run.entity';

// Back-compat re-exports of the value-types now owned by @agents-hub/shared.
// Type-only (`export type`) so they are fully erased at runtime — the migration
// CLI loads this package via a relative import without path-mapping and must
// never resolve the @agents-hub/shared alias at runtime.
export type {
  IsolationMode,
  MergeGate,
  RunStatus,
  RunIsolation,
  RunCost,
  ArtifactKind,
  ScheduleOverlapPolicy,
  ScheduleSpec,
  WorkflowKind,
  WorkflowConfig,
  SequentialConfig,
  SequentialStepConfig,
  FanOutConfig,
  CrossRepoConfig,
  CrossRepoTargeting,
  WorkflowRunStatus,
  WorkflowRunInput,
  WorkflowContext,
  WorkflowContextStep,
  WorkflowReviewWorktree,
  WorkflowStepStatus,
  WorkflowStepResult,
} from '@agents-hub/shared';

import { Settings } from './settings.entity';
import { AgentBackend } from './agent-backend.entity';
import { Project } from './project.entity';
import { Run } from './run.entity';
import { RunEvent } from './run-event.entity';
import { Artifact } from './artifact.entity';
import { PermissionProfile } from './permission-profile.entity';
import { Schedule } from './schedule.entity';
import { Workflow } from './workflow.entity';
import { WorkflowRun } from './workflow-run.entity';
import { WorkflowStepRun } from './workflow-step-run.entity';

/** All entity classes — used by the DataSource and TypeORM module. */
export const ENTITIES = [
  Settings,
  AgentBackend,
  Project,
  Run,
  RunEvent,
  Artifact,
  PermissionProfile,
  Schedule,
  Workflow,
  WorkflowRun,
  WorkflowStepRun,
];
