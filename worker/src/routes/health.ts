import { Hono } from 'hono';
import type { AppEnv } from '../env';
import { VERSION } from '../version';

export const health = new Hono<AppEnv>();

health.get('/', (c) =>
  c.json(
    { ok: true as const, version: c.env.APP_VERSION ?? VERSION, now: new Date().toISOString() },
    200,
    { 'Cache-Control': 'no-store' },
  ),
);