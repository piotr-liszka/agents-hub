import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ConfigService } from '@nestjs/config';
import type { ProjectPreview } from '@agents-hub/shared';
import {
  RecordingService,
  buildRecorderArgs,
  type PreviewHandle,
  type RecordingOps,
} from './recording.service';

// fs/promises is stubbed so doRecord's mkdir never touches disk.
vi.mock('node:fs/promises', () => ({
  mkdir: vi.fn(async () => undefined),
  readFile: vi.fn(async () => '{}'),
}));

const PREVIEW: ProjectPreview = {
  cmd: 'pnpm dev',
  url: 'http://localhost:4200',
  readyTimeoutMs: 5_000,
};

/** A fake ops where probe becomes ready after `readyAfter` polls. */
function makeOps(over: Partial<RecordingOps> = {}, readyAfter = 0): RecordingOps {
  let clock = 0;
  let probes = 0;
  const handle: PreviewHandle = { pid: 4321, kill: vi.fn() };
  return {
    startPreview: vi.fn(() => handle),
    stopPreview: vi.fn(async () => undefined),
    probe: vi.fn(async () => ++probes > readyAfter),
    runRecorder: vi.fn(async () => undefined),
    readManifest: vi.fn(async () => ({ videos: [], screenshots: [] })),
    // Advance the virtual clock on each sleep so the deadline loop terminates.
    sleep: vi.fn(async (ms: number) => {
      clock += ms;
    }),
    now: vi.fn(() => clock),
    ...over,
  };
}

const config = { get: vi.fn(() => undefined) } as unknown as ConfigService;

describe('buildRecorderArgs', () => {
  it('always sets --url/--out/--name', () => {
    expect(buildRecorderArgs({ url: 'u', outDir: 'o', name: 'demo' })).toEqual([
      '--url',
      'u',
      '--out',
      'o',
      '--name',
      'demo',
    ]);
  });

  it('adds --seconds and --spec only when provided', () => {
    expect(
      buildRecorderArgs({ url: 'u', outDir: 'o', name: 'd', seconds: 12, specPath: '/s.mjs' }),
    ).toEqual(['--url', 'u', '--out', 'o', '--name', 'd', '--seconds', '12', '--spec', '/s.mjs']);
  });
});

describe('RecordingService.recordRun', () => {
  beforeEach(() => vi.clearAllMocks());
  afterEach(() => vi.restoreAllMocks());

  it('boots preview, waits for the URL, runs the recorder, then stops preview', async () => {
    const ops = makeOps({}, /* readyAfter */ 2);
    const service = new RecordingService(config, ops);

    const media = await service.recordRun({
      worktreePath: '/wt',
      preview: PREVIEW,
      outDir: '/runs/r1/media',
      name: 'r1',
      seconds: 6,
    });

    expect(ops.startPreview).toHaveBeenCalledWith('pnpm dev', '/wt');
    // Probed until ready (2 false + 1 true).
    expect((ops.probe as ReturnType<typeof vi.fn>).mock.calls.length).toBe(3);
    expect(ops.runRecorder).toHaveBeenCalledWith(
      process.execPath,
      expect.stringContaining('record-url.mjs'),
      ['--url', PREVIEW.url, '--out', '/runs/r1/media', '--name', 'r1', '--seconds', '6'],
    );
    expect(ops.stopPreview).toHaveBeenCalledOnce();
    expect(media).toEqual({ videos: [], screenshots: [] });
  });

  it('stops the preview even when the recorder throws', async () => {
    const ops = makeOps({ runRecorder: vi.fn(async () => Promise.reject(new Error('boom'))) });
    const service = new RecordingService(config, ops);

    await expect(
      service.recordRun({ worktreePath: '/wt', preview: PREVIEW, outDir: '/o' }),
    ).rejects.toThrow('boom');
    expect(ops.stopPreview).toHaveBeenCalledOnce();
  });

  it('throws (and stops preview) when the URL never becomes ready', async () => {
    const ops = makeOps({ probe: vi.fn(async () => false) }, Infinity);
    const service = new RecordingService(config, ops);

    await expect(
      service.recordRun({
        worktreePath: '/wt',
        preview: { ...PREVIEW, readyTimeoutMs: 1_500 },
        outDir: '/o',
      }),
    ).rejects.toThrow(/did not become ready/);
    expect(ops.runRecorder).not.toHaveBeenCalled();
    expect(ops.stopPreview).toHaveBeenCalledOnce();
  });

  it('serializes concurrent recordings (no overlap)', async () => {
    let active = 0;
    let maxActive = 0;
    const ops = makeOps({
      runRecorder: vi.fn(async () => {
        active++;
        maxActive = Math.max(maxActive, active);
        await Promise.resolve();
        active--;
      }),
    });
    const service = new RecordingService(config, ops);

    await Promise.all([
      service.recordRun({ worktreePath: '/wt', preview: PREVIEW, outDir: '/a' }),
      service.recordRun({ worktreePath: '/wt', preview: PREVIEW, outDir: '/b' }),
      service.recordRun({ worktreePath: '/wt', preview: PREVIEW, outDir: '/c' }),
    ]);

    expect(maxActive).toBe(1);
    expect((ops.runRecorder as ReturnType<typeof vi.fn>).mock.calls.length).toBe(3);
  });

  it('one failed recording does not break the next in the queue', async () => {
    const runRecorder = vi
      .fn()
      .mockRejectedValueOnce(new Error('first fails'))
      .mockResolvedValueOnce(undefined);
    const ops = makeOps({ runRecorder });
    const service = new RecordingService(config, ops);

    const first = service.recordRun({ worktreePath: '/wt', preview: PREVIEW, outDir: '/a' });
    const second = service.recordRun({ worktreePath: '/wt', preview: PREVIEW, outDir: '/b' });

    await expect(first).rejects.toThrow('first fails');
    await expect(second).resolves.toEqual({ videos: [], screenshots: [] });
  });

  it('requires preview.cmd and preview.url', async () => {
    const ops = makeOps();
    const service = new RecordingService(config, ops);
    await expect(
      service.recordRun({
        worktreePath: '/wt',
        preview: { cmd: '', url: '' },
        outDir: '/o',
      }),
    ).rejects.toThrow(/required/);
  });
});
