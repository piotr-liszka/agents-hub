/**
 * Back-compat re-exports of platform-agnostic value-types now owned by
 * `@agents-hub/shared`. These are TYPE-ONLY re-exports (`export type`) so the
 * TypeORM migration CLI — which loads this package via a RELATIVE import and
 * runs with TS_NODE_TRANSPILE_ONLY (no path-mapping) — never needs to resolve
 * the `@agents-hub/shared` alias at runtime. The transpiler erases them.
 */
export type { AgentKind, BackendCapabilities, ProjectDetected } from '@agents-hub/shared';
