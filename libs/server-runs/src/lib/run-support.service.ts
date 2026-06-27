import {
  BadRequestException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import {
  AgentBackend,
  GUEST_SETTINGS_ID,
  Project,
  Settings,
} from '@agents-hub/server-database';

/**
 * Small shared provider for the lookups duplicated across {@link RunService}
 * and the workflow engine: load the guest settings row, resolve a project, and
 * resolve a backend (explicit id → default → first enabled). Keeping them here
 * de-dups the previously identical private copies and makes the
 * "settings not seeded" failure a typed 503 instead of a 500 leaking an
 * internal message.
 */
@Injectable()
export class RunSupportService {
  constructor(
    @InjectRepository(Settings) private readonly settings: Repository<Settings>,
    @InjectRepository(Project) private readonly projects: Repository<Project>,
    @InjectRepository(AgentBackend)
    private readonly backends: Repository<AgentBackend>,
  ) {}

  /**
   * The singleton guest settings row. Throws a typed 503 (not a bare Error →
   * 500 leaking internal text) when the DB has not been seeded.
   */
  async requireSettings(): Promise<Settings> {
    const settings = await this.settings.findOne({ where: { id: GUEST_SETTINGS_ID } });
    if (!settings) {
      throw new ServiceUnavailableException(
        'Settings not seeded — run `pnpm db:seed`.',
      );
    }
    return settings;
  }

  /** Resolve a project by id (404 if missing). */
  async requireProject(id: string): Promise<Project> {
    const project = await this.projects.findOne({ where: { id } });
    if (!project) {
      throw new NotFoundException(`Project not found: ${id}`);
    }
    return project;
  }

  /** Load multiple backends by id (for in-memory display-field lookup maps). */
  findBackendsByIds(ids: string[]): Promise<AgentBackend[]> {
    if (!ids.length) return Promise.resolve([]);
    return this.backends.find({ where: { id: In(ids) } });
  }

  /** Resolve a backend by id (404 if missing). */
  async requireBackend(id: string): Promise<AgentBackend> {
    const backend = await this.backends.findOne({ where: { id } });
    if (!backend) {
      throw new NotFoundException(`Backend not found: ${id}`);
    }
    return backend;
  }

  /**
   * Resolve an explicit backend id, or fall back to the configured default
   * backend, or finally the first enabled backend. Used by the workflow engine
   * where steps may omit an explicit backend.
   */
  async resolveBackend(backendId: string | null | undefined): Promise<AgentBackend> {
    if (backendId) {
      return this.requireBackend(backendId);
    }
    const settings = await this.settings.findOne({ where: { id: GUEST_SETTINGS_ID } });
    if (settings?.defaultBackendId) {
      return this.requireBackend(settings.defaultBackendId);
    }
    const any = await this.backends.findOne({ where: { enabled: true } });
    if (!any) {
      throw new BadRequestException('No backend available — set a default backend.');
    }
    return any;
  }
}
