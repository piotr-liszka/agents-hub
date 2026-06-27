import { describe, expect, it } from 'vitest';
import { toDockerSpawn, type DockerOptions } from './docker-executor';
import type { SpawnSpec } from './adapter';

const hostSpec = (over: Partial<SpawnSpec> = {}): SpawnSpec => ({
  cmd: '/usr/bin/claude',
  args: ['-p', '--add-dir=/host/worktree', 'do the thing'],
  cwd: '/host/worktree',
  env: { HOME: '/home/user', PATH: '/usr/bin' } as NodeJS.ProcessEnv,
  ...over,
});

const baseOpts = (over: Partial<DockerOptions> = {}): DockerOptions => ({
  image: 'agents-hub-agent',
  worktreePath: '/host/worktree',
  innerCmd: 'claude',
  home: '/root',
  ...over,
});

describe('toDockerSpawn', () => {
  it('produces a `docker run --rm -i` spawn with the docker client as cmd', () => {
    const spec = toDockerSpawn(hostSpec(), baseOpts());
    expect(spec.cmd).toBe('docker');
    expect(spec.args.slice(0, 3)).toEqual(['run', '--rm', '-i']);
    // cwd + env carry through from the host spec.
    expect(spec.cwd).toBe('/host/worktree');
    expect(spec.env).toEqual({ HOME: '/home/user', PATH: '/usr/bin' });
  });

  it('adds `--network none` by default and omits it when network is allowed', () => {
    expect(toDockerSpawn(hostSpec(), baseOpts()).args).toContain('--network');
    const offline = toDockerSpawn(hostSpec(), baseOpts()).args;
    expect(offline[offline.indexOf('--network') + 1]).toBe('none');

    const online = toDockerSpawn(hostSpec(), baseOpts({ allowNetwork: true })).args;
    expect(online).not.toContain('--network');
  });

  it('mounts the worktree at /work and chdir into it', () => {
    const args = toDockerSpawn(hostSpec(), baseOpts()).args;
    expect(args).toContain('-v');
    expect(args).toContain('/host/worktree:/work');
    expect(args[args.indexOf('-w') + 1]).toBe('/work');
  });

  it('honors a custom containerWorkdir for both the mount and the rewrite', () => {
    const args = toDockerSpawn(hostSpec(), baseOpts({ containerWorkdir: '/sandbox' })).args;
    expect(args).toContain('/host/worktree:/sandbox');
    expect(args[args.indexOf('-w') + 1]).toBe('/sandbox');
    expect(args).toContain('--add-dir=/sandbox');
  });

  it('mounts the cliAuthDir read-only when provided, and skips it otherwise', () => {
    const withAuth = toDockerSpawn(hostSpec(), baseOpts({ cliAuthDir: '/home/user/.claude' })).args;
    expect(withAuth).toContain('/home/user/.claude:/home/user/.claude:ro');

    const withoutAuth = toDockerSpawn(hostSpec(), baseOpts()).args;
    expect(withoutAuth.some((a) => a.endsWith(':ro'))).toBe(false);
  });

  it('exposes HOME via -e using the provided home', () => {
    const args = toDockerSpawn(hostSpec(), baseOpts({ home: '/root' })).args;
    expect(args[args.indexOf('-e') + 1]).toBe('HOME=/root');
  });

  it('falls back to env HOME then /root when home is unset', () => {
    const withEnvHome = toDockerSpawn(hostSpec({ env: {} as NodeJS.ProcessEnv }), {
      image: 'img',
      worktreePath: '/host/worktree',
      innerCmd: 'claude',
    }).args;
    // process.env.HOME (the test runner's) or '/root' — assert the prefix shape.
    expect(withEnvHome[withEnvHome.indexOf('-e') + 1]).toMatch(/^HOME=.+/);
  });

  it('places the image then the inner CLI name (NOT the host binPath)', () => {
    const args = toDockerSpawn(hostSpec(), baseOpts()).args;
    const imgIdx = args.indexOf('agents-hub-agent');
    expect(imgIdx).toBeGreaterThan(-1);
    expect(args[imgIdx + 1]).toBe('claude');
    expect(args).not.toContain('/usr/bin/claude');
  });

  it('honors a custom image name', () => {
    const args = toDockerSpawn(hostSpec(), baseOpts({ image: 'custom:tag' })).args;
    expect(args).toContain('custom:tag');
  });

  it('rewrites every host worktree path occurrence in the inner args to the workdir', () => {
    const spec = hostSpec({
      args: ['-p', '--add-dir=/host/worktree', '--out', '/host/worktree/result.txt', 'prompt'],
    });
    const args = toDockerSpawn(spec, baseOpts()).args;
    expect(args).toContain('--add-dir=/work');
    expect(args).toContain('/work/result.txt');
    // No stray host path leaks into the INNER argv (after the image). The
    // docker-level `-v <host>:/work` mount legitimately references the host path.
    const innerArgs = args.slice(args.indexOf('agents-hub-agent') + 1);
    expect(innerArgs.filter((a) => a.includes('/host/worktree'))).toHaveLength(0);
  });

  it('preserves inner args that contain no host path', () => {
    const args = toDockerSpawn(hostSpec(), baseOpts()).args;
    expect(args.at(-1)).toBe('do the thing');
  });

  describe('rejects mount paths containing a colon', () => {
    it.each([
      ['worktreePath', baseOpts({ worktreePath: '/host/wt:evil' })],
      ['cliAuthDir', baseOpts({ cliAuthDir: '/home/user/.claude:ro,bind' })],
      ['containerWorkdir', baseOpts({ containerWorkdir: '/work:extra' })],
    ])('throws when %s contains ":"', (_label, opts) => {
      // worktreePath rewrite uses the host worktree, so keep the host spec valid.
      const spec = hostSpec({ args: ['-p', 'prompt'], cwd: opts.worktreePath });
      expect(() => toDockerSpawn(spec, opts)).toThrowError(/must not contain ':'/);
    });

    it('accepts colon-free paths', () => {
      expect(() => toDockerSpawn(hostSpec(), baseOpts({ cliAuthDir: '/a/b' }))).not.toThrow();
    });
  });

  describe('argv ordering invariants', () => {
    it('keeps docker flags before the image and inner argv after it', () => {
      const args = toDockerSpawn(hostSpec(), baseOpts({ cliAuthDir: '/home/user/.claude' })).args;
      const imgIdx = args.indexOf('agents-hub-agent');
      // All docker-level flags appear before the image.
      ['run', '--rm', '-i', '--network', '-w', '-e'].forEach((flag) => {
        expect(args.indexOf(flag)).toBeLessThan(imgIdx);
      });
      // Inner CLI argv appears after the image.
      expect(args.indexOf('-p')).toBeGreaterThan(imgIdx);
    });
  });
});
