import path from 'node:path';
import { serve } from '@hono/node-server';
import { createApp } from './app.js';
import { createRepository } from './db.js';

function parseArg(flag: string): string | undefined {
  const idx = process.argv.indexOf(flag);
  if (idx >= 0 && process.argv[idx + 1]) return process.argv[idx + 1];
  const prefix = `${flag}=`;
  const match = process.argv.find((a) => a.startsWith(prefix));
  return match ? match.slice(prefix.length) : undefined;
}

async function main() {
  const portRaw = parseArg('--port') || process.env.DEFAULT_APP_PORT || process.env.PORT || '8000';
  const port = Number.parseInt(portRaw, 10) || 8000;
  const hostname = parseArg('--host') || process.env.HOST || '0.0.0.0';

  const envStatic = (process.env.SERVE_STATIC_DIR || '').trim();
  const staticDir: string = envStatic
    ? path.resolve(envStatic)
    : path.resolve(process.cwd(), 'frontend', 'dist', 'brokershield', 'browser');

  const repo = createRepository();
  await repo.init();

  const bundle = createApp({ repo, staticDir });

  let imapTimer: NodeJS.Timeout | null = null;
  const scheduleImapPoller = (minutes: number) => {
    if (imapTimer) clearInterval(imapTimer);
    const intervalMins = Math.max(5, Math.min(1440, Number(minutes) || 15));
    bundle.imapStatus.pollMinutes = intervalMins;
    imapTimer = setInterval(() => {
      bundle.ingestImapReplies(false).catch(() => {
        // errors recorded inside bundle.imapStatus
      });
    }, intervalMins * 60 * 1000);
    imapTimer.unref();
  };

  bundle.onPollMinutesChanged = scheduleImapPoller;
  const settings = await repo.getEmailSettings();
  scheduleImapPoller(settings.imap_poll_minutes);

  const server = serve(
    {
      fetch: bundle.app.fetch,
      port,
      hostname,
    },
    (info) => {
      console.log(
        `BrokerShield Hono API listening on http://${info.address}:${info.port} (store: ${repo.kind}${staticDir ? ', SPA: enabled' : ''})`,
      );
    },
  );

  const shutdown = async () => {
    if (imapTimer) clearInterval(imapTimer);
    server.close();
    await repo.close();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((err) => {
  console.error('Failed to start BrokerShield Hono server:', err);
  process.exit(1);
});
