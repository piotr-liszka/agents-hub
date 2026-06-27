import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { detectProject } from './project-detect';

describe('detectProject', () => {
  let dir: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'ah-detect-'));
  });
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it('returns an empty object for a bare directory', () => {
    expect(detectProject(dir)).toEqual({});
  });

  it('detects the package manager from the lockfile (pnpm wins over npm)', () => {
    writeFileSync(join(dir, 'pnpm-lock.yaml'), '');
    writeFileSync(join(dir, 'package-lock.json'), '{}');
    expect(detectProject(dir).packageManager).toBe('pnpm');
  });

  it('detects npm from package-lock.json', () => {
    writeFileSync(join(dir, 'package-lock.json'), '{}');
    expect(detectProject(dir).packageManager).toBe('npm');
  });

  it('flags an Nx workspace and uses nx commands', () => {
    writeFileSync(join(dir, 'nx.json'), '{}');
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ scripts: { test: 'x' } }));
    const detected = detectProject(dir);
    expect(detected.isNx).toBe(true);
    expect(detected.testCmd).toBe('nx run-many -t test');
    expect(detected.buildCmd).toBe('nx run-many -t build');
    expect(detected.lintCmd).toBe('nx run-many -t lint');
  });

  it('detects frameworks from dependencies and devDependencies', () => {
    writeFileSync(
      join(dir, 'package.json'),
      JSON.stringify({
        dependencies: { '@angular/core': '^21', react: '^19' },
        devDependencies: { typeorm: '^0.3' },
      }),
    );
    expect(detectProject(dir).frameworks).toEqual(['Angular', 'React', 'TypeORM']);
  });

  it('derives test/build/lint commands from package.json scripts with the detected pm', () => {
    writeFileSync(join(dir, 'yarn.lock'), '');
    writeFileSync(
      join(dir, 'package.json'),
      JSON.stringify({ scripts: { test: 'vitest', build: 'tsc' } }),
    );
    const detected = detectProject(dir);
    expect(detected.testCmd).toBe('yarn run test');
    expect(detected.buildCmd).toBe('yarn run build');
    expect(detected.lintCmd).toBeUndefined();
  });

  it('tolerates an unreadable package.json', () => {
    writeFileSync(join(dir, 'package.json'), '{ not json');
    mkdirSync(join(dir, 'sub'));
    expect(detectProject(dir)).toEqual({});
  });
});
