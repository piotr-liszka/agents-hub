/**
 * The daemon's OWN sensitive config — never needed by a spawned agent CLI and
 * never safe to expose to a model-driven process that runs arbitrary tools in a
 * worktree (a prompt-injected agent could `printenv` and exfiltrate them).
 *
 * Note: provider credentials the CLIs DO need (e.g. ANTHROPIC_API_KEY) are
 * intentionally NOT scrubbed — they are the agent's own auth. We only strip the
 * hub's database connection and its local access token.
 */
const SCRUBBED_ENV_KEYS = [
  'DATABASE_URL',
  'DATABASE_PATH',
  'DB_HOST',
  'DB_PORT',
  'DB_USER',
  'DB_NAME',
  'DB_PASSWORD',
  'LOCAL_ACCESS_TOKEN',
] as const;

/**
 * Build the environment for a spawned agent child: the hub's process env with
 * its own secrets removed, overlaid with any per-run `extra` vars. Use this for
 * every agent spawn instead of passing `process.env` through verbatim.
 */
export function childEnv(extra?: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env };
  for (const key of SCRUBBED_ENV_KEYS) {
    delete env[key];
  }
  return extra ? { ...env, ...extra } : env;
}
