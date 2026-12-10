import { Hono } from 'hono';
import { LoginInput, type SessionUser } from '@easytrain/shared';
import type { Env } from '../env';
import { first, run } from '../db';
import { checkPasswordHash, generatePasswordHash } from '../passwords';
import { clearCookie, newSession, readSession, secretOf, sessionCookie, signSession } from '../session';
import { isAppOrigin } from '../cors';

export const auth = new Hono<{ Bindings: Env }>();

type UserRow = SessionUser & { password_hash: string; session_version: number };

auth.get('/me', async (c) => {
  const session = await readSession(c.req.header('cookie'), secretOf(c.env));
  if (!session) return c.json({ ok: true as const, user: null }, 200, { 'Cache-Control': 'no-store' });
  const user = await first<SessionUser>(
    c.env,
    'SELECT id, username, role FROM users WHERE id = ?',
    session.uid,
  );
  return c.json({ ok: true as const, user }, 200, { 'Cache-Control': 'no-store' });
});

auth.post('/login', async (c) => {
  const parsed = LoginInput.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ ok: false, error: 'invalid_input' }, 400);
  const user = await first<UserRow>(c.env, 'SELECT * FROM users WHERE username = ?', parsed.data.username);
  if (!user || !(await checkPasswordHash(user.password_hash, parsed.data.password))) {
    return c.json({ ok: false, error: 'bad_credentials' }, 401);
  }
  const token = await signSession(newSession(user), secretOf(c.env));
  c.header('Set-Cookie', sessionCookie(token, 7 * 24 * 3600, isAppOrigin(c.req.header('Origin'))));
  return c.json({ ok: true, user: { id: user.id, username: user.username, role: user.role } });
});

auth.post('/register', async (c) => {
  const parsed = LoginInput.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ ok: false, error: 'invalid_input' }, 400);
  const existing = await first<{ id: number }>(c.env, 'SELECT id FROM users WHERE username = ?', parsed.data.username);
  if (existing) return c.json({ ok: false, error: 'username_taken' }, 409);
  const admins = await first<{ n: number }>(c.env, "SELECT COUNT(*) AS n FROM users WHERE role = 'admin'");
  const role = admins && admins.n > 0 ? 'learner' : 'admin';
  const hash = await generatePasswordHash(parsed.data.password);
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const inviteCode = Array.from(crypto.getRandomValues(new Uint8Array(8)))
    .map((byte) => alphabet[byte % alphabet.length])
    .join('');
  const inserted = await run(
    c.env,
    'INSERT INTO users (username, password_hash, role, invite_code) VALUES (?, ?, ?, ?)',
    parsed.data.username,
    hash,
    role,
    inviteCode,
  );
  const id = Number(inserted.meta.last_row_id);
  const token = await signSession(newSession({ id, username: parsed.data.username, role }), secretOf(c.env));
  c.header('Set-Cookie', sessionCookie(token, 7 * 24 * 3600, isAppOrigin(c.req.header('Origin'))));
  return c.json({ ok: true, user: { id, username: parsed.data.username, role } }, 201);
});

auth.post('/logout', (c) => {
  c.header('Set-Cookie', clearCookie(isAppOrigin(c.req.header('Origin'))));
  return c.json({ ok: true }, 200);
});