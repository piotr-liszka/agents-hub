#!/usr/bin/env node
// One-command onboarding for agents-hub.
// Run via `pnpm setup` (which runs `pnpm install` first, then this script).
// Idempotent: safe to re-run any time.
import { execSync } from 'node:child_process';
import { existsSync, copyFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const log = (msg) => console.log(`\n\x1b[36m▸ ${msg}\x1b[0m`);
const run = (cmd, opts = {}) => execSync(cmd, { cwd: root, stdio: 'inherit', ...opts });

// 1. Local env file
const envPath = join(root, '.env');
if (!existsSync(envPath)) {
  copyFileSync(join(root, '.env.example'), envPath);
  log('Created .env from .env.example (edit it if your paths/ports differ).');
} else {
  log('.env already present — leaving it untouched.');
}

// 2. Database: an embedded SQLite file under .data/ (no server, no Docker).
//    Ensure the directory exists, then create/upgrade the schema via migrations.
log('Preparing the local SQLite database…');
mkdirSync(join(root, '.data'), { recursive: true });

log('Running migrations…');
run('pnpm db:migrate');

// 3. Seed: guest settings, detected agent CLIs, discovered projects
log('Seeding guest settings, agent backends, and projects…');
run('pnpm db:seed');

log('✅ Setup complete — run "pnpm start" to launch the stack.');
