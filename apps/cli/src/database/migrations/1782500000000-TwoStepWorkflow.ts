import { MigrationInterface, QueryRunner } from 'typeorm';

export class TwoStepWorkflow1782500000000 implements MigrationInterface {
  name = 'TwoStepWorkflow1782500000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // Settings: per-step (plan / implement) backend + model + permission
    // defaults. Null backend/model fall back to the global default at launch;
    // the permission profiles default to 'safe-edit' so existing rows stay
    // able to write (the plan step writes a spec).
    await queryRunner.query(`ALTER TABLE "settings" ADD "plan_backend_id" varchar`);
    await queryRunner.query(`ALTER TABLE "settings" ADD "plan_model" varchar`);
    await queryRunner.query(
      `ALTER TABLE "settings" ADD "plan_permission_profile" varchar NOT NULL DEFAULT ('safe-edit')`,
    );
    await queryRunner.query(`ALTER TABLE "settings" ADD "implement_backend_id" varchar`);
    await queryRunner.query(`ALTER TABLE "settings" ADD "implement_model" varchar`);
    await queryRunner.query(
      `ALTER TABLE "settings" ADD "implement_permission_profile" varchar NOT NULL DEFAULT ('safe-edit')`,
    );

    // Runs: two-step structure (plan → approve → implement). `two_step` is a
    // `simple-json` column → TEXT on better-sqlite3.
    await queryRunner.query(`ALTER TABLE "runs" ADD "mode" varchar NOT NULL DEFAULT ('single')`);
    await queryRunner.query(`ALTER TABLE "runs" ADD "phase" varchar`);
    await queryRunner.query(`ALTER TABLE "runs" ADD "spec" text`);
    await queryRunner.query(`ALTER TABLE "runs" ADD "two_step" text`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "runs" DROP COLUMN "two_step"`);
    await queryRunner.query(`ALTER TABLE "runs" DROP COLUMN "spec"`);
    await queryRunner.query(`ALTER TABLE "runs" DROP COLUMN "phase"`);
    await queryRunner.query(`ALTER TABLE "runs" DROP COLUMN "mode"`);
    await queryRunner.query(`ALTER TABLE "settings" DROP COLUMN "implement_permission_profile"`);
    await queryRunner.query(`ALTER TABLE "settings" DROP COLUMN "implement_model"`);
    await queryRunner.query(`ALTER TABLE "settings" DROP COLUMN "implement_backend_id"`);
    await queryRunner.query(`ALTER TABLE "settings" DROP COLUMN "plan_permission_profile"`);
    await queryRunner.query(`ALTER TABLE "settings" DROP COLUMN "plan_model"`);
    await queryRunner.query(`ALTER TABLE "settings" DROP COLUMN "plan_backend_id"`);
  }
}
