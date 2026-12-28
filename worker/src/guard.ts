import { HTTPException } from 'hono/http-exception';
import type { Context } from 'hono';
import type { Role } from '@easytrain/shared';
import type { AppEnv } from './env';
import { first } from './db';
import { readSession, secretOf } from './session';

export async function loadSession(c: Context<AppEnv>) {
  return readSession(c.req.header('cookie'), secretOf(c.env));
}

export function requireUser(c: Context<AppEnv>) {
  const session = c.get('session');
  if (!session) throw new HTTPException(401, { message: 'unauthorized' });
  return session;
}

export async function requireRole(
  c: Context<AppEnv>,
  allowed: readonly Role[],
): Promise<{ uid: number; role: Role }> {
  const session = requireUser(c);
  const row = await first<{ role: string }>(c.env, 'SELECT role FROM users WHERE id = ?', session.uid);
  if (!row || !allowed.includes(row.role as Role)) {
    throw new HTTPException(403, { message: 'forbidden' });
  }
  return { uid: session.uid, role: row.role as Role };
}
