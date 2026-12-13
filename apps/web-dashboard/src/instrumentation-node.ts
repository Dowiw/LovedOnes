import { startServiceHeartbeatFromUrl } from '@loved-ones/shared/telemetry';

export function registerNodeTelemetry(): void {
  const redisUrl = (process.env.REDIS_URL ?? '').trim();
  if (!redisUrl) return;

  const g = globalThis as typeof globalThis & {
    __lovedOnesWebHeartbeatStarted?: boolean;
  };
  if (g.__lovedOnesWebHeartbeatStarted) return;
  g.__lovedOnesWebHeartbeatStarted = true;

  startServiceHeartbeatFromUrl({
    service: 'web-dashboard',
    redisUrl,
    version: process.env.NEXT_PUBLIC_APP_VERSION ?? null,
  });
}
