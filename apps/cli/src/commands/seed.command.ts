import { execFileSync, execSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Command, CommandRunner } from 'nest-commander';
import {
  AgentBackend,
  AgentKind,
  BackendCapabilities,
  GUEST_SETTINGS_ID,
  PermissionProfile,
  Project,
  Settings,
  Workflow,
  WorkflowConfig,
  WorkflowKind,
} from '@agents-hub/server-database';

interface BackendSpec {
  kind: AgentKind;
  label: string;
  capabilities: BackendCapabilities;
}

interface PermissionProfileSpec {
  name: string;
  label: string;
  permissionMode: string;
  allowEdits: boolean;
  description: string;
  /** Claude-style tool allow-list (empty = no explicit allow-list). */
  allowTools: string[];
  /** Claude-style tool deny-list (empty = nothing denied). */
  denyTools: string[];
}

/** Selectable permission presets, upserted idempotently by `name`. */
const PERMISSION_PROFILE_SPECS: PermissionProfileSpec[] = [
  {
    name: 'read-only',
    label: 'Read-only',
    permissionMode: 'plan',
    allowEdits: false,
    description: 'Plan mode — agent inspects and proposes but does not edit.',
    // Deny all mutation/exec tools so the agent can only read & propose.
    allowTools: [],
    denyTools: ['Edit', 'Write', 'NotebookEdit', 'Bash'],
  },
  {
    name: 'safe-edit',
    label: 'Safe edit',
    permissionMode: 'acceptEdits',
    allowEdits: true,
    description: 'Auto-accepts edits inside the isolated worktree.',
    // Allow reads/edits + git via Bash; no blanket shell or network access.
    allowTools: ['Read', 'Edit', 'Write', 'Bash(git *)'],
    denyTools: [],
  },
  {
    name: 'trusted',
    label: 'Trusted',
    permissionMode: 'acceptEdits',
    allowEdits: true,
    description: 'Trusted preset — auto-accepts edits in the worktree.',
    // Everything: no explicit allow/deny lists.
    allowTools: [],
    denyTools: [],
  },
];

interface WorkflowTemplateSpec {
  name: string;
  kind: WorkflowKind;
  description: string;
  config: WorkflowConfig;
}

/** One example workflow template per kind, upserted idempotently by `name`. */
const WORKFLOW_TEMPLATE_SPECS: WorkflowTemplateSpec[] = [
  {
    name: 'Plan then implement',
    kind: 'sequential',
    description: 'A read-only planning step feeds an editing step in one worktree.',
    config: {
      steps: [
        {
          key: 'plan',
          label: 'Plan',
          promptTemplate: 'Plan how to: {{input.prompt}}. List concrete steps.',
        },
        {
          key: 'do',
          label: 'Implement',
          promptTemplate: 'Implement this plan:\n{{steps.plan.lastText}}',
        },
      ],
    },
  },
  {
    name: 'Best of N',
    kind: 'fan_out',
    description: 'Spawn N candidate implementations, then a judge picks the winner.',
    config: {
      n: 2,
      implementPromptTemplate: 'Implement: {{input.prompt}}',
      judge: { promptTemplate: 'Pick the best candidate for: {{input.prompt}}.' },
    },
  },
  {
    name: 'Apply across repos',
    kind: 'cross_repo',
    description: 'Apply the same prompt to every project carrying a tag.',
    config: {
      promptTemplate: '{{input.prompt}}',
      targeting: { tag: 'fleet' },
    },
  },
];

const BACKEND_SPECS: BackendSpec[] = [
  {
    kind: 'claude',
    label: 'Claude Code',
    capabilities: {
      streaming: true,
      toolDetail: true,
      livePermission: false,
      cost: true,
      resume: true,
      sessionInjection: true,
    },
  },
  {
    kind: 'gemini',
    label: 'Gemini CLI',
    capabilities: {
      streaming: true,
      toolDetail: false,
      livePermission: false,
      cost: false,
      resume: true,
      sessionInjection: false,
    },
  },
  {
    kind: 'cursor-agent',
    label: 'Cursor Agent',
    capabilities: {
      streaming: true,
      toolDetail: false,
      livePermission: false,
      cost: false,
      resume: true,
      sessionInjection: true,
    },
  },
];

@Command({
  name: 'seed',
  description: 'Seed guest settings, detect agent CLIs, and register projects',
})
export class SeedCommand extends CommandRunner {
  constructor(
    @InjectRepository(Settings)
    private readonly settings: Repository<Settings>,
    @InjectRepository(AgentBackend)
    private readonly backends: Repository<AgentBackend>,
    @InjectRepository(Project)
    private readonly projects: Repository<Project>,
    @InjectRepository(PermissionProfile)
    private readonly profiles: Repository<PermissionProfile>,
    @InjectRepository(Workflow)
    private readonly workflows: Repository<Workflow>,
  ) {
    super();
  }

  async run(): Promise<void> {
    await this.seedSettings();
    await this.detectBackends();
    await this.registerProjects();
    await this.pickDefaultBackend();
    await this.seedPermissionProfiles();
    await this.seedWorkflowTemplates();
    console.log('\n✔ seed complete');
  }

  private async seedWorkflowTemplates(): Promise<void> {
    for (const spec of WORKFLOW_TEMPLATE_SPECS) {
      let workflow = await this.workflows.findOne({ where: { name: spec.name } });
      if (!workflow) {
        workflow = this.workflows.create({ name: spec.name });
      }
      workflow.kind = spec.kind;
      workflow.description = spec.description;
      workflow.config = spec.config;
      await this.workflows.save(workflow);
    }
    const total = await this.workflows.count();
    console.log(`• workflow templates: ${total} total`);
  }

  private async seedPermissionProfiles(): Promise<void> {
    for (const spec of PERMISSION_PROFILE_SPECS) {
      let profile = await this.profiles.findOne({ where: { name: spec.name } });
      if (!profile) {
        profile = this.profiles.create({ name: spec.name });
      }
      profile.label = spec.label;
      profile.permissionMode = spec.permissionMode;
      profile.allowEdits = spec.allowEdits;
      profile.description = spec.description;
      profile.allowTools = spec.allowTools;
      profile.denyTools = spec.denyTools;
      await this.profiles.save(profile);
    }
    const total = await this.profiles.count();
    console.log(`• permission profiles: ${total} total`);
  }

  private async seedSettings(): Promise<void> {
    let settings = await this.settings.findOne({
      where: { id: GUEST_SETTINGS_ID },
    });
    if (!settings) {
      settings = this.settings.create({ id: GUEST_SETTINGS_ID });
    }
    settings.worktreesRoot =
      process.env['WORKTREES_ROOT'] ?? join(homeDir(), '.agents-hub', 'worktrees');
    settings.runsRoot = process.env['RUNS_ROOT'] ?? join(homeDir(), '.agents-hub', 'runs');
    settings.projectRoots = projectRoots();
    await this.settings.save(settings);
    console.log(`• settings: guest row ready (roots: ${settings.projectRoots.join(', ')})`);
  }

  private async detectBackends(): Promise<void> {
    for (const spec of BACKEND_SPECS) {
      const binPath = which(spec.kind);
      if (!binPath) {
        console.log(`• backend ${spec.kind}: not found on PATH — skipped`);
        continue;
      }
      let backend = await this.backends.findOne({ where: { kind: spec.kind } });
      if (!backend) {
        backend = this.backends.create({ kind: spec.kind });
      }
      backend.label = spec.label;
      backend.binPath = binPath;
      backend.capabilities = spec.capabilities;
      backend.enabled = true;
      await this.backends.save(backend);
      console.log(`• backend ${spec.kind}: ${binPath}`);
    }
  }

  private async registerProjects(): Promise<void> {
    let registered = 0;
    for (const root of projectRoots()) {
      if (!existsSync(root)) {
        continue;
      }
      for (const entry of safeReaddir(root)) {
        const absPath = join(root, entry);
        if (!existsSync(join(absPath, '.git'))) {
          continue;
        }
        const existing = await this.projects.findOne({ where: { absPath } });
        if (existing) {
          continue;
        }
        const project = this.projects.create({
          name: entry,
          absPath,
          defaultBranch: currentBranch(absPath),
          tags: [],
          detected: {},
          enabled: true,
        });
        await this.projects.save(project);
        registered++;
      }
    }
    const total = await this.projects.count();
    console.log(`• projects: ${registered} new, ${total} total`);
  }

  private async pickDefaultBackend(): Promise<void> {
    const settings = await this.settings.findOne({
      where: { id: GUEST_SETTINGS_ID },
    });
    if (!settings || settings.defaultBackendId) {
      return;
    }
    const preferred =
      (await this.backends.findOne({ where: { kind: 'claude' } })) ??
      (await this.backends.findOne({ where: {} }));
    if (preferred) {
      settings.defaultBackendId = preferred.id;
      await this.settings.save(settings);
      console.log(`• default backend: ${preferred.label}`);
    }
  }
}

function homeDir(): string {
  return process.env['HOME'] ?? process.env['USERPROFILE'] ?? '.';
}

function projectRoots(): string[] {
  return (process.env['PROJECT_ROOTS'] ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

function which(bin: string): string | null {
  try {
    return execSync(`command -v ${bin}`, { encoding: 'utf8' }).trim() || null;
  } catch {
    return null;
  }
}

function currentBranch(repo: string): string | null {
  try {
    // execFile (argv, no shell): the repo path is passed as an argument, so a
    // PROJECT_ROOTS entry containing shell metacharacters can't execute code.
    return (
      execFileSync('git', ['-C', repo, 'rev-parse', '--abbrev-ref', 'HEAD'], {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
      }).trim() || null
    );
  } catch {
    return null;
  }
}

function safeReaddir(dir: string): string[] {
  try {
    return readdirSync(dir, { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => d.name);
  } catch {
    return [];
  }
}
