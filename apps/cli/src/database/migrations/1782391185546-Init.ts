import { MigrationInterface, QueryRunner } from 'typeorm';

export class Init1782391185546 implements MigrationInterface {
  name = 'Init1782391185546';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TABLE "settings" ("id" varchar(26) PRIMARY KEY NOT NULL, "created_at" datetime NOT NULL DEFAULT (datetime('now')), "updated_at" datetime NOT NULL DEFAULT (datetime('now')), "default_backend_id" varchar, "worktrees_root" varchar NOT NULL, "runs_root" varchar NOT NULL, "project_roots" text NOT NULL DEFAULT ('[]'), "default_permission_profile" varchar NOT NULL DEFAULT ('safe-edit'), "concurrency_limit" integer NOT NULL DEFAULT (3), "theme" varchar NOT NULL DEFAULT ('system'), "max_wall_clock_sec" integer NOT NULL DEFAULT (1800), "max_cost_usd" numeric(12,4) NOT NULL DEFAULT (5), "merge_gate" text NOT NULL DEFAULT ('{"runTests":false,"denyGlobs":["**/package-lock.json","**/pnpm-lock.yaml","**/.github/**"]}'), "isolation_mode" varchar NOT NULL DEFAULT ('worktree'))`,
    );
    await queryRunner.query(
      `CREATE TABLE "agent_backends" ("id" varchar(26) PRIMARY KEY NOT NULL, "created_at" datetime NOT NULL DEFAULT (datetime('now')), "updated_at" datetime NOT NULL DEFAULT (datetime('now')), "kind" varchar NOT NULL, "label" varchar NOT NULL, "bin_path" varchar NOT NULL, "default_model" varchar, "enabled" boolean NOT NULL DEFAULT (1), "extra_args" text NOT NULL DEFAULT ('[]'), "capabilities" text, "concurrency_limit" integer NOT NULL DEFAULT (1))`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_0df965b14ab2dcee2925de1ae1" ON "agent_backends" ("kind") `,
    );
    await queryRunner.query(
      `CREATE TABLE "projects" ("id" varchar(26) PRIMARY KEY NOT NULL, "created_at" datetime NOT NULL DEFAULT (datetime('now')), "updated_at" datetime NOT NULL DEFAULT (datetime('now')), "name" varchar NOT NULL, "abs_path" varchar NOT NULL, "default_branch" varchar, "tags" text NOT NULL DEFAULT ('[]'), "detected" text NOT NULL DEFAULT ('{}'), "preview" text, "enabled" boolean NOT NULL DEFAULT (1), "last_run_at" datetime, "deleted_at" datetime)`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "IDX_40989466528aefeb48a5c9bbff" ON "projects" ("abs_path") `,
    );
    await queryRunner.query(
      `CREATE TABLE "runs" ("id" varchar(26) PRIMARY KEY NOT NULL, "created_at" datetime NOT NULL DEFAULT (datetime('now')), "updated_at" datetime NOT NULL DEFAULT (datetime('now')), "project_id" varchar NOT NULL, "backend_id" varchar NOT NULL, "status" varchar NOT NULL DEFAULT ('queued'), "trigger" varchar NOT NULL DEFAULT ('manual'), "prompt" text NOT NULL, "model" varchar, "permission_mode" varchar, "session_id" varchar, "isolation" text, "cost" text, "summary" text, "error" text, "parent_run_id" varchar, "schedule_id" varchar, "workflow_run_id" varchar, "step_key" varchar, "started_at" datetime, "ended_at" datetime)`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_116e0228e735b86128438370e9" ON "runs" ("project_id") `,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_b16dc0e7c7de36b4916783be51" ON "runs" ("backend_id") `,
    );
    await queryRunner.query(`CREATE INDEX "IDX_960d03633e2a14a4bdf668aa1e" ON "runs" ("status") `);
    await queryRunner.query(
      `CREATE INDEX "IDX_f075cef8f9adf187f9b9da7700" ON "runs" ("schedule_id") `,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_a197f4513c53a0421111713c9a" ON "runs" ("workflow_run_id") `,
    );
    await queryRunner.query(
      `CREATE TABLE "run_events" ("id" varchar(26) PRIMARY KEY NOT NULL, "created_at" datetime NOT NULL DEFAULT (datetime('now')), "updated_at" datetime NOT NULL DEFAULT (datetime('now')), "run_id" varchar NOT NULL, "seq" integer NOT NULL, "ts" bigint NOT NULL, "type" varchar NOT NULL, "payload" text NOT NULL)`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_5d8974d438d9e9eb7dd9f6856d" ON "run_events" ("run_id") `,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_run_events_run_seq" ON "run_events" ("run_id", "seq") `,
    );
    await queryRunner.query(
      `CREATE TABLE "artifacts" ("id" varchar(26) PRIMARY KEY NOT NULL, "created_at" datetime NOT NULL DEFAULT (datetime('now')), "updated_at" datetime NOT NULL DEFAULT (datetime('now')), "run_id" varchar NOT NULL, "kind" varchar NOT NULL, "path" varchar, "meta" text NOT NULL DEFAULT ('{}'))`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_3468f92022f7d5254bf3240954" ON "artifacts" ("run_id") `,
    );
    await queryRunner.query(
      `CREATE TABLE "permission_profiles" ("id" varchar(26) PRIMARY KEY NOT NULL, "created_at" datetime NOT NULL DEFAULT (datetime('now')), "updated_at" datetime NOT NULL DEFAULT (datetime('now')), "name" varchar NOT NULL, "label" varchar NOT NULL, "permission_mode" varchar NOT NULL, "allow_edits" boolean NOT NULL DEFAULT (0), "allow_tools" text NOT NULL DEFAULT ('[]'), "deny_tools" text NOT NULL DEFAULT ('[]'), "description" text)`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "IDX_190da0b00dd85c48fbcd355efd" ON "permission_profiles" ("name") `,
    );
    await queryRunner.query(
      `CREATE TABLE "schedules" ("id" varchar(26) PRIMARY KEY NOT NULL, "created_at" datetime NOT NULL DEFAULT (datetime('now')), "updated_at" datetime NOT NULL DEFAULT (datetime('now')), "name" varchar NOT NULL, "enabled" boolean NOT NULL DEFAULT (1), "cron" varchar NOT NULL, "timezone" varchar NOT NULL DEFAULT ('UTC'), "spec" text NOT NULL DEFAULT ('{}'), "overlap_policy" varchar NOT NULL DEFAULT ('skip'), "last_run_at" datetime, "last_run_id" varchar, "next_run_at" datetime)`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_c096ffd447988a43681807ffd0" ON "schedules" ("enabled") `,
    );
    await queryRunner.query(
      `CREATE TABLE "workflows" ("id" varchar(26) PRIMARY KEY NOT NULL, "created_at" datetime NOT NULL DEFAULT (datetime('now')), "updated_at" datetime NOT NULL DEFAULT (datetime('now')), "name" varchar NOT NULL, "description" text, "kind" varchar NOT NULL, "default_backend_id" varchar, "concurrency_limit" integer NOT NULL DEFAULT (3), "config" text NOT NULL DEFAULT ('{}'))`,
    );
    await queryRunner.query(
      `CREATE TABLE "workflow_runs" ("id" varchar(26) PRIMARY KEY NOT NULL, "created_at" datetime NOT NULL DEFAULT (datetime('now')), "updated_at" datetime NOT NULL DEFAULT (datetime('now')), "workflow_id" varchar NOT NULL, "status" varchar NOT NULL DEFAULT ('running'), "input" text NOT NULL DEFAULT ('{}'), "project_id" varchar, "context" text NOT NULL DEFAULT ('{}'), "review_worktree" text, "error" text, "started_at" datetime, "ended_at" datetime)`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_a2995918456c0a612cf1e5ba22" ON "workflow_runs" ("workflow_id") `,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_043a902b25faa1ff76a96f56e7" ON "workflow_runs" ("status") `,
    );
    await queryRunner.query(
      `CREATE TABLE "workflow_step_runs" ("id" varchar(26) PRIMARY KEY NOT NULL, "created_at" datetime NOT NULL DEFAULT (datetime('now')), "updated_at" datetime NOT NULL DEFAULT (datetime('now')), "workflow_run_id" varchar NOT NULL, "key" varchar NOT NULL, "label" varchar, "status" varchar NOT NULL DEFAULT ('pending'), "run_id" varchar, "depends_on" text NOT NULL DEFAULT ('[]'), "result" text, "started_at" datetime, "ended_at" datetime, "error" text)`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_739a9850cb68f1aca83a26f4de" ON "workflow_step_runs" ("workflow_run_id") `,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX "IDX_739a9850cb68f1aca83a26f4de"`);
    await queryRunner.query(`DROP TABLE "workflow_step_runs"`);
    await queryRunner.query(`DROP INDEX "IDX_043a902b25faa1ff76a96f56e7"`);
    await queryRunner.query(`DROP INDEX "IDX_a2995918456c0a612cf1e5ba22"`);
    await queryRunner.query(`DROP TABLE "workflow_runs"`);
    await queryRunner.query(`DROP TABLE "workflows"`);
    await queryRunner.query(`DROP INDEX "IDX_c096ffd447988a43681807ffd0"`);
    await queryRunner.query(`DROP TABLE "schedules"`);
    await queryRunner.query(`DROP INDEX "IDX_190da0b00dd85c48fbcd355efd"`);
    await queryRunner.query(`DROP TABLE "permission_profiles"`);
    await queryRunner.query(`DROP INDEX "IDX_3468f92022f7d5254bf3240954"`);
    await queryRunner.query(`DROP TABLE "artifacts"`);
    await queryRunner.query(`DROP INDEX "IDX_run_events_run_seq"`);
    await queryRunner.query(`DROP INDEX "IDX_5d8974d438d9e9eb7dd9f6856d"`);
    await queryRunner.query(`DROP TABLE "run_events"`);
    await queryRunner.query(`DROP INDEX "IDX_a197f4513c53a0421111713c9a"`);
    await queryRunner.query(`DROP INDEX "IDX_f075cef8f9adf187f9b9da7700"`);
    await queryRunner.query(`DROP INDEX "IDX_960d03633e2a14a4bdf668aa1e"`);
    await queryRunner.query(`DROP INDEX "IDX_b16dc0e7c7de36b4916783be51"`);
    await queryRunner.query(`DROP INDEX "IDX_116e0228e735b86128438370e9"`);
    await queryRunner.query(`DROP TABLE "runs"`);
    await queryRunner.query(`DROP INDEX "IDX_40989466528aefeb48a5c9bbff"`);
    await queryRunner.query(`DROP TABLE "projects"`);
    await queryRunner.query(`DROP INDEX "IDX_0df965b14ab2dcee2925de1ae1"`);
    await queryRunner.query(`DROP TABLE "agent_backends"`);
    await queryRunner.query(`DROP TABLE "settings"`);
  }
}
