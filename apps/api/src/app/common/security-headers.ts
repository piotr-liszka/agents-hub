/**
 * Security response headers applied to every response. These matter most when
 * the daemon serves the dashboard over a tunnel / in single-origin SERVE_WEB
 * mode: `X-Frame-Options` blocks clickjacking of the UI, `Referrer-Policy`
 * keeps any `?token=` in a URL from leaking via the Referer header, and
 * `nosniff` stops content-type confusion.
 */
export const SECURITY_HEADERS: Readonly<Record<string, string>> = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
};

/** Minimal structural view of the response we touch (no @types/express dep). */
interface ResLike {
  setHeader(name: string, value: string): void;
}
type NextLike = () => void;

/** Express-style middleware that sets {@link SECURITY_HEADERS} on every response. */
export function securityHeaders(_req: unknown, res: ResLike, next: NextLike): void {
  for (const [name, value] of Object.entries(SECURITY_HEADERS)) {
    res.setHeader(name, value);
  }
  next();
}
