import { afterEach, describe, expect, it } from 'vitest';
import { childEnv } from './child-env';

describe('childEnv', () => {
  const snapshot = { ...process.env };

  afterEach(() => {
    for (const key of Object.keys(process.env)) {
      delete process.env[key];
    }
    Object.assign(process.env, snapshot);
  });

  it("strips the daemon's own secrets but keeps everything else (incl. provider creds)", () => {
    process.env['DATABASE_URL'] = 'postgres://u:p@h/db';
    process.env['DB_PASSWORD'] = 'pw';
    process.env['LOCAL_ACCESS_TOKEN'] = 'tok';
    process.env['ANTHROPIC_API_KEY'] = 'sk-keep';
    process.env['PATH'] = '/usr/bin';

    const env = childEnv();

    expect(env['DATABASE_URL']).toBeUndefined();
    expect(env['DB_PASSWORD']).toBeUndefined();
    expect(env['LOCAL_ACCESS_TOKEN']).toBeUndefined();
    // The agent CLI's own auth must NOT be stripped.
    expect(env['ANTHROPIC_API_KEY']).toBe('sk-keep');
    expect(env['PATH']).toBe('/usr/bin');
  });

  it('overlays per-run extra vars on top of the scrubbed base', () => {
    expect(childEnv({ MY_RUN_VAR: 'x' })['MY_RUN_VAR']).toBe('x');
  });

  it('does not mutate process.env', () => {
    process.env['DB_PASSWORD'] = 'pw';
    childEnv();
    expect(process.env['DB_PASSWORD']).toBe('pw');
  });
});
