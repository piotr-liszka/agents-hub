import { Injectable, Logger } from '@nestjs/common';
import {
  WorktreeService,
  type MergeStrategy,
} from '@agents-hub/server-worktrees';

/** A worktree under review: its path, branch, and base SHA. */
export interface ReviewWorktree {
  path: string;
  branch: string;
  baseSha: string;
}

/** Outcome of a successful {@link ReviewService.reviewMerge}. */
export interface ReviewMergeResult {
  /** The commit SHA created from the worktree's changes before merging. */
  commit: string;
}

/**
 * The worktree commit→merge→remove ("approve") and discard ("reject/cancel")
 * sequences, factored out of {@link RunService} and the workflow engine which
 * previously each re-implemented them. Behavior is identical to the originals.
 */
@Injectable()
export class ReviewService {
  private readonly logger = new Logger(ReviewService.name);

  constructor(private readonly worktrees: WorktreeService) {}

  /**
   * Approve a review worktree: commit all its changes, merge the branch into
   * the project at `projectAbsPath` using `strategy`, then remove the worktree.
   * Returns the commit SHA so callers can record it as an artifact.
   */
  async reviewMerge(
    worktree: ReviewWorktree,
    projectAbsPath: string,
    strategy: MergeStrategy,
    message: string,
  ): Promise<ReviewMergeResult> {
    const commit = await this.worktrees.commitAll(worktree.path, message);
    await this.worktrees.merge(projectAbsPath, worktree.branch, strategy);
    await this.worktrees.remove(worktree.path);
    return { commit };
  }

  /**
   * Discard a review worktree (reject/cancel): best-effort removal that never
   * throws, so a settle-to-terminal status flow is not derailed by a stale
   * worktree.
   */
  async reviewDiscard(worktree: Pick<ReviewWorktree, 'path'>): Promise<void> {
    await this.worktrees.remove(worktree.path).catch((err: unknown) => {
      const m = err instanceof Error ? err.message : String(err);
      this.logger.warn(`Failed to remove review worktree ${worktree.path}: ${m}`);
    });
  }
}
