import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { Logger, ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import { WsAdapter } from '@nestjs/platform-ws';
import { AppModule } from './app/app.module';
import { securityHeaders } from './app/common/security-headers';

/** Loopback host names; binding to one of these keeps the daemon machine-local. */
const LOOPBACK_HOSTS = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1', 'localhost']);

/** Minimum length for a LOCAL_ACCESS_TOKEN when the daemon is bound off-loopback. */
const MIN_TOKEN_LENGTH = 16;

function isLoopbackHost(host: string): boolean {
  return LOOPBACK_HOSTS.has(host) || host.startsWith('127.');
}

/**
 * CORS policy. In single-origin SERVE_WEB mode the UI and API share an origin,
 * so CORS is off. In dev the Angular dev server proxies /api + /ws (same-origin
 * to the browser), so we only need to permit the dev web origin for any direct
 * cross-origin calls — never reflect arbitrary origins. `ALLOWED_ORIGINS`
 * (comma-separated) overrides the default for custom setups. Credentials are
 * intentionally NOT enabled: auth is a header/query token, not a cookie.
 */
function corsOptions(): { origin: false | string[] } {
  if (shouldServeWeb()) {
    return { origin: false };
  }
  const explicit = (process.env.ALLOWED_ORIGINS ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  if (explicit.length > 0) {
    return { origin: explicit };
  }
  const webPort = process.env.WEB_PORT ?? '4207';
  return { origin: [`http://localhost:${webPort}`, `http://127.0.0.1:${webPort}`] };
}

/**
 * Minimal structural views of the express req/res/next used by the SPA fallback,
 * so we avoid a direct dependency on `@types/express` (a transitive dep of
 * platform-express that isn't on our resolve path).
 */
interface SpaRequest {
  method: string;
  path: string;
}
interface SpaResponse {
  sendFile(path: string): void;
}
type SpaNext = () => void;

/**
 * Resolve the built Angular `browser` bundle directory for single-origin serving.
 * Honors WEB_DIST (absolute path) first, then falls back to the conventional Nx
 * output relative to the current working directory.
 */
function resolveWebDir(): string {
  const fromEnv = process.env.WEB_DIST;
  if (fromEnv) {
    return fromEnv;
  }
  return join(process.cwd(), 'dist/apps/web/browser');
}

/**
 * In production / server mode we serve the web bundle from the SAME origin and
 * port as the daemon (the hermes/openclaw single-process model): one process,
 * one URL. Enabled by SERVE_WEB=true or NODE_ENV==='production'. Dev mode leaves
 * this off — the Angular dev server keeps serving the UI and proxies /api + /ws.
 */
function shouldServeWeb(): boolean {
  return process.env.SERVE_WEB === 'true' || process.env.NODE_ENV === 'production';
}

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule);
  app.setGlobalPrefix('api');
  // Realtime gateway uses the raw `ws` platform (path '/ws'); the global
  // 'api' prefix does not apply to gateways.
  app.useWebSocketAdapter(new WsAdapter(app));
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      // Reject unknown fields with a 400 instead of silently stripping them.
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );
  // Security headers on every response (clickjacking + referrer/token-leak
  // hardening); set early so static assets and the SPA shell are covered too.
  app.use(securityHeaders);
  // CORS: an explicit localhost allow-list (never reflect arbitrary origins).
  app.enableCors(corsOptions());

  // Single-origin production serving: mount the built Angular bundle on the same
  // port as /api + /ws. platform-express provides useStaticAssets (no new dep).
  if (shouldServeWeb()) {
    const webDir = resolveWebDir();
    if (!existsSync(webDir)) {
      Logger.warn(
        `SERVE_WEB is on but the web bundle was not found at ${webDir}. ` +
          `Build it (nx build web) or set WEB_DIST. Serving /api + /ws only.`,
      );
    } else {
      // index:false so static middleware doesn't auto-serve index.html for '/';
      // the SPA fallback below owns that and all deep links.
      app.useStaticAssets(webDir, { index: false });
      const indexHtml = join(webDir, 'index.html');
      app.use((req: SpaRequest, res: SpaResponse, next: SpaNext) => {
        // SPA fallback: any GET that is NOT an /api route, NOT the /ws upgrade,
        // and was not already served as a static asset returns index.html so
        // Angular deep links (e.g. /runs/abc) work on hard refresh.
        if (req.method !== 'GET') {
          return next();
        }
        if (req.path.startsWith('/api') || req.path === '/ws') {
          return next();
        }
        return res.sendFile(indexHtml);
      });
      Logger.log(`📦 Serving web bundle (single origin) from ${webDir}`);
    }
  }

  // Bind loopback by default (hermes/openclaw model); set API_HOST=0.0.0.0 for
  // containers/server mode. Read through ConfigService (resolved after
  // AppModule init, so ConfigModule has loaded .env) rather than process.env.
  const config = app.get(ConfigService);
  const host = config.get<string>('API_HOST') ?? '127.0.0.1';
  const port = Number(config.get<string>('API_PORT') ?? 3007);

  // Fail-closed: binding off-loopback exposes the daemon to the network, where
  // the guest model relies entirely on LOCAL_ACCESS_TOKEN. Refuse to start if
  // that token is missing or too weak — never silently ship an open daemon.
  const token = (config.get<string>('LOCAL_ACCESS_TOKEN') ?? '').trim();
  if (!isLoopbackHost(host) && token.length < MIN_TOKEN_LENGTH) {
    Logger.error(
      `Refusing to start: API_HOST=${host} is not loopback but LOCAL_ACCESS_TOKEN is ` +
        `missing or shorter than ${MIN_TOKEN_LENGTH} chars. Set a strong token for remote ` +
        `access, or bind API_HOST=127.0.0.1.`,
    );
    process.exit(1);
  }

  await app.listen(port, host);
  Logger.log(`🚀 agents-hub daemon running on http://${host}:${port}/api`);
}

bootstrap();
