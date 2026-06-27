import type { SpawnSpec } from './adapter';

/** Options describing how to wrap a CLI spawn inside a Docker container. */
export interface DockerOptions {
  /** The image to run the agent CLI inside (e.g. 'agents-hub-agent'). */
  image: string;
  /**
   * Absolute path to the worktree on the host. Mounted at the in-container
   * working directory so file edits land on the host worktree.
   */
  worktreePath: string;
  /**
   * The CLI's auth/config directory on the host (e.g. ~/.claude, ~/.gemini),
   * mounted read-only so the host login works inside the container. Optional.
   */
  cliAuthDir?: string;
  /**
   * Whether the container may reach the network. Defaults to false → the run is
   * fully offline (`--network none`). Set true when a gate/run needs net.
   */
  allowNetwork?: boolean;
  /** The working directory inside the container. Defaults to '/work'. */
  containerWorkdir?: string;
  /** HOME to expose inside the container so the CLI finds its config. */
  home?: string;
  /**
   * The CLI executable name to invoke INSIDE the container (e.g. 'claude',
   * 'gemini', 'cursor-agent'). The host `spec.cmd` is an absolute host path that
   * does not exist in the image, so the container invokes the CLI by name (it is
   * installed globally / on PATH in the image).
   */
  innerCmd: string;
}

/** Default in-container working directory the host worktree is mounted at. */
const CONTAINER_WORKDIR = '/work';

/**
 * Guard a path used as a docker `-v` mount source/target. Docker treats `:` as
 * the separator between the source, target and option fields, so a path that
 * itself contains a colon silently corrupts the mount spec (or, worse, lets a
 * caller inject extra mount fields). Reject such paths up front.
 */
function assertSafeMountPath(label: string, value: string): void {
  if (value.includes(':')) {
    throw new Error(`${label} must not contain ':' (got ${JSON.stringify(value)})`);
  }
}

/**
 * Rewrite a host {@link SpawnSpec} (produced by an adapter's `buildSpawn`) into
 * a `docker run ...` spawn that executes the SAME inner CLI argv inside a
 * container.
 *
 * Crucially, stdout/stderr pass through `docker run -i` unchanged, so the
 * adapter's JSONL stream parser keeps working with no modification — only the
 * process being supervised differs (the docker client, which forwards signals
 * to the container, so {@link ProcessManager.cancel} still tears the run down).
 *
 * The inner argv references the worktree by the IN-CONTAINER path: the adapter
 * built `--add-dir=<hostWorktree>` / cwd against the host path, so we rewrite
 * any occurrence of the host worktree path to the container workdir.
 */
export function toDockerSpawn(spec: SpawnSpec, opts: DockerOptions): SpawnSpec {
  const workdir = opts.containerWorkdir ?? CONTAINER_WORKDIR;
  const home = opts.home ?? process.env['HOME'] ?? '/root';

  // A colon in any mount path would corrupt the `-v src:dst[:opts]` spec, so
  // reject it before assembling the spawn.
  assertSafeMountPath('worktreePath', opts.worktreePath);
  assertSafeMountPath('containerWorkdir', workdir);
  if (opts.cliAuthDir) {
    assertSafeMountPath('cliAuthDir', opts.cliAuthDir);
  }

  const dockerArgs: string[] = ['run', '--rm', '-i'];

  // Network isolation: offline by default.
  if (!opts.allowNetwork) {
    dockerArgs.push('--network', 'none');
  }

  // Mount the worktree read-write at the container workdir and chdir into it.
  dockerArgs.push('-v', `${opts.worktreePath}:${workdir}`);
  dockerArgs.push('-w', workdir);

  // Mount the CLI's auth/config dir read-only so the host login carries over.
  if (opts.cliAuthDir) {
    dockerArgs.push('-v', `${opts.cliAuthDir}:${opts.cliAuthDir}:ro`);
  }

  // Expose HOME so the CLI resolves ~/.<cli> to the mounted auth dir.
  dockerArgs.push('-e', `HOME=${home}`);

  // The image, then the inner CLI argv. The inner binary is invoked by NAME
  // inside the container (its host binPath does not exist there), so we use the
  // adapter kind / CLI name rather than spec.cmd's host path.
  dockerArgs.push(opts.image);
  dockerArgs.push(opts.innerCmd);

  // Rewrite any host worktree path in the args to the container workdir.
  const rewritten = spec.args.map((a) => a.split(opts.worktreePath).join(workdir));
  dockerArgs.push(...rewritten);

  return {
    cmd: 'docker',
    args: dockerArgs,
    // Run the docker client itself from the host worktree (harmless; the mount
    // controls what the container sees).
    cwd: spec.cwd,
    env: spec.env,
  };
}
