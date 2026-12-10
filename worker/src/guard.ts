import { HTTPException } from 'hono/http-exception';
import type { Context } from 'hono';
import type { AppEnv } from './env';
import { readSession, secretOf } from './session';

export async function loadSession(c: Context<AppEnv>) {
  return readSession(c.req.header('cookie'), secretOf(c.env));
}

export function requireUser(c: Context<AppEnv>) {
  const session = c.get('session');
  if (!session) throw new HTTPException(401, { message: 'unauthorized' });
  return session;
}
