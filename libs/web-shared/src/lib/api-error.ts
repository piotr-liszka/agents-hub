/**
 * Extract a human-readable message from an HTTP / unknown error.
 *
 * Prefers the daemon's structured error body (`e.error.message`, which may be a
 * validation-message array), then falls back to the transport `e.message`, then
 * `String(e)`.
 */
export function apiErrorMessage(e: unknown): string {
  if (e && typeof e === 'object') {
    const err = e as { error?: { message?: unknown }; message?: unknown };
    const apiMsg = err.error?.message;
    if (Array.isArray(apiMsg)) {
      return apiMsg.join('; ');
    }
    if (typeof apiMsg === 'string' && apiMsg) {
      return apiMsg;
    }
    if ('message' in err && err.message != null) {
      return String(err.message);
    }
  }
  return String(e);
}
