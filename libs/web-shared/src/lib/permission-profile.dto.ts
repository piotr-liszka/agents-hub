/**
 * A reusable permission profile from `GET /api/permission-profiles`.
 *
 * Frontend-only API contract (the backend models this as a TypeORM entity).
 * Lives here because `CatalogService` returns it; feature models re-export it
 * so existing `from './run.models'` imports keep working.
 */
export interface PermissionProfileDto {
  id: string;
  name: string;
  label: string;
  permissionMode: string;
  allowEdits: boolean;
  description: string | null;
}
