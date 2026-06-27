import { existsSync, readdirSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import type { BrowseResponse, FsEntry } from '@agents-hub/shared';

/**
 * Local-filesystem directory browser backing the project picker. Read-only;
 * lists only directories so the UI can drill into a tree and pick a repo.
 * This is a local-first single-user tool, so browsing the host FS is by design.
 */
@Injectable()
export class FsService {
  /**
   * List the immediate child directories of `path` (defaulting to the user's
   * home directory). Each entry is flagged with whether it is a git repo so the
   * picker can highlight registerable directories.
   */
  browse(path?: string): BrowseResponse {
    const target = path && path.trim().length > 0 ? resolve(path) : homedir();

    if (!existsSync(target)) {
      throw new NotFoundException(`Path does not exist: ${target}`);
    }
    let isDir = false;
    try {
      isDir = statSync(target).isDirectory();
    } catch {
      isDir = false;
    }
    if (!isDir) {
      throw new BadRequestException(`Not a directory: ${target}`);
    }

    const entries: FsEntry[] = [];
    for (const dirent of safeReaddir(target)) {
      if (!dirent.isDirectory()) {
        continue;
      }
      const absPath = join(target, dirent.name);
      entries.push({
        name: dirent.name,
        absPath,
        isDir: true,
        isGitRepo: existsSync(join(absPath, '.git')),
      });
    }
    entries.sort((a, b) => a.name.localeCompare(b.name));

    const parent = dirname(target);
    return {
      path: target,
      parent: parent === target ? null : parent,
      entries,
    };
  }
}

function safeReaddir(dir: string) {
  try {
    return readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
}
