import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import { FsService } from './fs.service';

describe('FsService', () => {
  let service: FsService;
  let root: string;

  beforeEach(() => {
    service = new FsService();
    root = mkdtempSync(join(tmpdir(), 'ah-fs-'));
    mkdirSync(join(root, 'alpha'));
    mkdirSync(join(root, 'beta'));
    mkdirSync(join(root, 'beta', '.git')); // beta is a git repo
    writeFileSync(join(root, 'a-file.txt'), 'x'); // files are excluded
  });
  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it('lists only child directories, sorted, flagging git repos', () => {
    const res = service.browse(root);
    expect(res.path).toBe(root);
    expect(res.entries.map((e) => e.name)).toEqual(['alpha', 'beta']);
    expect(res.entries.every((e) => e.isDir)).toBe(true);
    const beta = res.entries.find((e) => e.name === 'beta');
    expect(beta?.isGitRepo).toBe(true);
    expect(res.entries.find((e) => e.name === 'alpha')?.isGitRepo).toBe(false);
  });

  it('reports the parent directory', () => {
    expect(service.browse(root).parent).toBe(dirname(root));
  });

  it('defaults to the home directory when no path is given', () => {
    expect(service.browse().path).toBe(homedir());
    expect(service.browse('   ').path).toBe(homedir());
  });

  it('throws NotFound for a non-existent path', () => {
    expect(() => service.browse(join(root, 'nope'))).toThrow(NotFoundException);
  });

  it('throws BadRequest when the path is a file, not a directory', () => {
    expect(() => service.browse(join(root, 'a-file.txt'))).toThrow(BadRequestException);
  });
});
