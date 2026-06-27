import { MigrationInterface, QueryRunner } from 'typeorm';

export class ProjectLastOpened1782600000000 implements MigrationInterface {
  name = 'ProjectLastOpened1782600000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // Records when a project was last selected as the current one, so the topbar
    // switcher can list the most recently opened projects first. Nullable: rows
    // that have never been opened sort last.
    await queryRunner.query(`ALTER TABLE "projects" ADD "last_opened_at" datetime`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "projects" DROP COLUMN "last_opened_at"`);
  }
}
