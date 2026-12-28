import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { z } from 'zod';
import { all, first } from '../db';
import type { AppEnv, Env } from '../env';
import { readBoundedJson } from '../domain/images';
import { SCOPE_ALL } from '../scope';
import { secretOf } from '../session';

export const inviteCodes = new Hono<AppEnv>();
export const adminInviteCodes = new Hono<AppEnv>();

const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
const inviteCode = z.string().length(8).regex(/^[A-Za-z0-9]{8}$/);
const positiveId = z.coerce.number().int().positive().safe();
const pageQuery = z.object({
  limit: positiveId.pipe(z.number().max(100)).default(20),
  cursor: positiveId.optional(),
});
const statuses = z.enum(['active', 'disabled', 'expired', 'exhausted']);
const createInput = z.object({
  code: inviteCode.optional(),
  label: z.string().trim().min(1).max(120),
  modules: z.array(z.string().min(1).refine((module) => module !== SCOPE_ALL)).min(1).max(500),
  maxRedemptions: z.number().int().positive().safe().nullable().default(null),
  expiresAt: z.string().datetime({ offset: true }).nullable().default(null),
});

const encoder = new TextEncoder();

async function inputJson(request: Request, limit: number): Promise<unknown> {
  try {
    return await readBoundedJson(request, limit, 'invalid_input');
  } catch (error) {
    if (error instanceof HTTPException && error.status === 413) return null;
    throw error;
  }
}

async function digest(key: CryptoKey, namespace: 'code' | 'ip', value: string): Promise<string> {
  const bytes = await crypto.subtle.sign('HMAC', key, encoder.encode('invite-code:' + namespace + ':' + value));
  return btoa(String.fromCharCode(...new Uint8Array(bytes)));
}

function inviteKey(env: Env): Promise<CryptoKey> {
  return crypto.subtle.importKey('raw', encoder.encode(env.INVITE_CODE_SECRET ?? secretOf(env)),
    { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
}

function generateCode(): string {
  let code = '';
  const limit = 256 - (256 % alphabet.length);
  while (code.length < 8) {
    for (const byte of crypto.getRandomValues(new Uint8Array(8))) {
      if (byte < limit) code += alphabet[byte % alphabet.length];
      if (code.length === 8) break;
    }
  }
  return code;
}

const windowSeconds = 60;

async function rateLimit(env: Env, userId: number, ipHash: string | null): Promise<number | null> {
  const seconds = Math.floor(Date.now() / 1000);
  const window = Math.floor(seconds / windowSeconds);
  const buckets = [{ key: 'user:' + userId, limit: 10 }];
  if (ipHash) buckets.push({ key: 'ip:' + ipHash, limit: 60 });
  const updates = buckets.map(({ key, limit }) => env.DB.prepare(
    'INSERT INTO invite_code_attempts (bucket, window, attempts) VALUES (?, ?, 1) ' +
    'ON CONFLICT (bucket) DO UPDATE SET window = excluded.window, ' +
    'attempts = CASE WHEN invite_code_attempts.window < excluded.window THEN 1 ELSE attempts + 1 END ' +
    'WHERE invite_code_attempts.window < excluded.window OR attempts < ? RETURNING attempts',
  ).bind(key, window, limit));
  const results = await env.DB.batch([
    ...updates,
    env.DB.prepare('DELETE FROM invite_code_attempts WHERE bucket IN ' +
      '(SELECT bucket FROM invite_code_attempts WHERE window < ? LIMIT 100)').bind(window - 1),
  ]);
  return results.slice(0, buckets.length).some((result) => !result.results.length)
    ? windowSeconds - (seconds % windowSeconds) : null;
}

type InviteRow = {
  id: number;
  code_suffix: string;
  label: string;
  modules: string;
  max_redemptions: number | null;
  redemption_count: number;
  expires_at: number | null;
  created_at: number;
  disabled_at: number | null;
  status: z.infer<typeof statuses>;
};

type RedemptionRow = { id: number; redeemed_at: number; granted_modules: string };
type AdminRedemptionRow = RedemptionRow & { user_id: number | null; username: string | null };

const statusSql = `CASE
  WHEN ic.disabled_at IS NOT NULL THEN 'disabled'
  WHEN ic.expires_at <= ? THEN 'expired'
  WHEN ic.redemption_count >= ic.max_redemptions THEN 'exhausted'
  ELSE 'active'
END`;
const inviteSelect = `SELECT ic.id, ic.code_suffix, ic.label, ic.max_redemptions, ic.redemption_count,
  ic.expires_at, ic.created_at, ic.disabled_at, ${statusSql} AS status,
  (SELECT json_group_array(module ORDER BY module) FROM invite_code_modules WHERE invite_code_id = ic.id) AS modules
  FROM invite_codes ic`;

function inviteItem(row: InviteRow) {
  return {
    id: row.id, label: row.label, maskedCode: '••••••' + row.code_suffix,
    modules: JSON.parse(row.modules) as string[], maxRedemptions: row.max_redemptions,
    redemptionCount: row.redemption_count, status: row.status,
    expiresAt: row.expires_at === null ? null : new Date(row.expires_at).toISOString(),
    createdAt: new Date(row.created_at).toISOString(),
    disabledAt: row.disabled_at === null ? null : new Date(row.disabled_at).toISOString(),
  };
}

function redemptionItem(row: RedemptionRow) {
  return {
    id: row.id, redeemedAt: new Date(row.redeemed_at).toISOString(),
    grantedModules: JSON.parse(row.granted_modules) as string[],
  };
}

function page<T extends { id: number }, U>(rows: T[], limit: number, item: (row: T) => U) {
  return {
    ok: true as const,
    items: rows.slice(0, limit).map(item),
    nextCursor: rows.length > limit ? String(rows[limit]!.id) : null,
  };
}

inviteCodes.post('/redeem', async (c) => {
  const user = c.get('session');
  if (!user) return c.json({ ok: false, error: 'unauthenticated' }, 401);
  const body = z.object({ code: inviteCode }).safeParse(await inputJson(c.req.raw, 1024));
  if (!body.success) return c.json({ ok: false, error: 'invalid_input' }, 400);

  const key = await inviteKey(c.env);
  const ip = c.req.header('CF-Connecting-IP');
  const wait = await rateLimit(c.env, user.uid, ip ? await digest(key, 'ip', ip) : null);
  if (wait !== null) {
    c.header('Retry-After', String(wait));
    return c.json({ ok: false, error: 'rate_limited' }, 429);
  }

  const hash = await digest(key, 'code', body.data.code);
  const now = Date.now();
  const db = c.env.DB;
  const [inserted, existing, code] = await db.batch([
    // A single INSERT checks the remaining seats and snapshots only missing modules.
    // The migration trigger adds those scopes and increments the count on a successful insert.
    db.prepare(`INSERT INTO invite_code_redemptions (invite_code_id, user_id, redeemed_at, granted_modules)
      SELECT id, ?, ?, missing FROM (
        SELECT ic.id, (SELECT json_group_array(m.module ORDER BY m.module) FROM invite_code_modules m
          WHERE m.invite_code_id = ic.id AND NOT EXISTS (
            SELECT 1 FROM user_scopes s WHERE s.user_id = u.id AND s.module IN (m.module, ?)
          )) AS missing
        FROM invite_codes ic JOIN users u ON u.id = ? AND u.role NOT IN ('admin', 'maintainer')
        WHERE ic.code_hash = ? AND ic.disabled_at IS NULL AND (ic.expires_at IS NULL OR ic.expires_at > ?)
          AND (ic.max_redemptions IS NULL OR ic.redemption_count < ic.max_redemptions)
      ) WHERE missing != '[]'
      ON CONFLICT (invite_code_id, user_id) DO NOTHING
      RETURNING id, redeemed_at, granted_modules`).bind(user.uid, now, SCOPE_ALL, user.uid, hash, now),
    db.prepare(`SELECT r.id, r.redeemed_at, r.granted_modules FROM invite_code_redemptions r
      JOIN invite_codes ic ON ic.id = r.invite_code_id WHERE ic.code_hash = ? AND r.user_id = ?`).bind(hash, user.uid),
    db.prepare('SELECT ' + statusSql + ' AS status FROM invite_codes ic WHERE ic.code_hash = ?').bind(now, hash),
  ]);
  const granted = inserted!.results[0] as RedemptionRow | undefined;
  if (granted) return c.json({ ok: true, status: 'redeemed', redemption: redemptionItem(granted) });
  const previous = existing!.results[0] as RedemptionRow | undefined;
  if (previous) return c.json({ ok: true, status: 'already_redeemed', redemption: redemptionItem(previous) });
  const state = code!.results[0] as Pick<InviteRow, 'status'> | undefined;
  if (!state) return c.json({ ok: false, error: 'invalid_code' }, 404);
  if (state.status !== 'active') return c.json({ ok: false, error: state.status }, 409);
  return c.json({ ok: true, status: 'already_has_access' });
});

inviteCodes.get('/redemptions', async (c) => {
  const user = c.get('session');
  if (!user) return c.json({ ok: false, error: 'unauthenticated' }, 401);
  const query = pageQuery.safeParse(c.req.query());
  if (!query.success) return c.json({ ok: false, error: 'invalid_input' }, 400);
  const { limit, cursor } = query.data;
  const rows = await all<RedemptionRow>(c.env,
    'SELECT id, redeemed_at, granted_modules FROM invite_code_redemptions WHERE user_id = ? ' +
    'AND id <= ? ORDER BY id DESC LIMIT ?', user.uid, cursor ?? Number.MAX_SAFE_INTEGER, limit + 1);
  return c.json(page(rows, limit, redemptionItem));
});

adminInviteCodes.get('/', async (c) => {
  const query = pageQuery.extend({ status: statuses.optional() }).safeParse(c.req.query());
  if (!query.success) return c.json({ ok: false, error: 'invalid_input' }, 400);
  const { limit, cursor, status } = query.data;
  const statusFilter = status === undefined ? '' : ' AND status = ?';
  const rows = await all<InviteRow>(c.env,
    'SELECT * FROM (' + inviteSelect + ') WHERE id <= ?' + statusFilter + ' ORDER BY id DESC LIMIT ?',
    Date.now(), cursor ?? Number.MAX_SAFE_INTEGER, ...(status === undefined ? [] : [status]), limit + 1);
  return c.json(page(rows, limit, inviteItem));
});

adminInviteCodes.post('/', async (c) => {
  const body = createInput.safeParse(await inputJson(c.req.raw, 128 * 1024));
  if (!body.success) return c.json({ ok: false, error: 'invalid_input' }, 400);
  const { code: specified, label, modules: requested, expiresAt, maxRedemptions } = body.data;
  const now = Date.now();
  const expires = expiresAt === null ? null : Date.parse(expiresAt);
  if (expires !== null && (!Number.isFinite(expires) || expires <= now)) {
    return c.json({ ok: false, error: 'invalid_input' }, 400);
  }
  const modules = [...new Set(requested)].sort();
  const modulesJson = JSON.stringify(modules);
  const key = await inviteKey(c.env);
  const db = c.env.DB;
  for (let attempt = 0; attempt < 5; attempt++) {
    const code = specified ?? generateCode();
    const hash = await digest(key, 'code', code);
    const suffix = code.slice(-2);
    const [created] = await db.batch([
      db.prepare(`INSERT INTO invite_codes (code_hash, code_suffix, label, max_redemptions, expires_at, created_at)
        SELECT ?, ?, ?, ?, ?, ? WHERE NOT EXISTS (
          SELECT 1 FROM json_each(?) m WHERE NOT EXISTS (SELECT 1 FROM questions q WHERE q.module = m.value)
        ) ON CONFLICT (code_hash) DO NOTHING RETURNING id`).bind(hash, suffix, label, maxRedemptions, expires, now, modulesJson),
      db.prepare(`INSERT INTO invite_code_modules (invite_code_id, module)
        SELECT ic.id, m.value FROM invite_codes ic CROSS JOIN json_each(?) m
        WHERE ic.code_hash = ? AND changes() = 1`).bind(modulesJson, hash),
    ]);
    const row = created!.results[0] as { id: number } | undefined;
    if (row) {
      c.header('Cache-Control', 'no-store');
      return c.json({ ok: true, code, item: inviteItem({
        id: row.id, code_suffix: suffix, label, modules: modulesJson, max_redemptions: maxRedemptions,
        redemption_count: 0, expires_at: expires, created_at: now, disabled_at: null, status: 'active',
      }) }, 201);
    }
    if (!await first(c.env, 'SELECT id FROM invite_codes WHERE code_hash = ?', hash)) {
      return c.json({ ok: false, error: 'invalid_modules' }, 400);
    }
    if (specified !== undefined) return c.json({ ok: false, error: 'code_taken' }, 409);
  }
  return c.json({ ok: false, error: 'code_generation_failed' }, 503);
});

adminInviteCodes.get('/:id/redemptions', async (c) => {
  const id = positiveId.safeParse(c.req.param('id'));
  const query = pageQuery.safeParse(c.req.query());
  if (!id.success || !query.success) return c.json({ ok: false, error: 'invalid_input' }, 400);
  if (!await first(c.env, 'SELECT id FROM invite_codes WHERE id = ?', id.data)) {
    return c.json({ ok: false, error: 'not_found' }, 404);
  }
  const { limit, cursor } = query.data;
  const rows = await all<AdminRedemptionRow>(c.env,
    'SELECT r.id, r.redeemed_at, r.granted_modules, u.id AS user_id, u.username ' +
    'FROM invite_code_redemptions r LEFT JOIN users u ON u.id = r.user_id ' +
    'WHERE r.invite_code_id = ? AND r.id <= ? ORDER BY r.id DESC LIMIT ?',
    id.data, cursor ?? Number.MAX_SAFE_INTEGER, limit + 1);
  return c.json(page(rows, limit, (row) => ({
    ...redemptionItem(row), userId: row.user_id, username: row.username ?? '已删除用户',
  })));
});

adminInviteCodes.post('/:id/disable', async (c) => {
  const id = positiveId.safeParse(c.req.param('id'));
  if (!id.success) return c.json({ ok: false, error: 'invalid_input' }, 400);
  const now = Date.now();
  const db = c.env.DB;
  const [, result] = await db.batch<InviteRow>([
    db.prepare('UPDATE invite_codes SET disabled_at = COALESCE(disabled_at, ?) WHERE id = ?').bind(now, id.data),
    db.prepare(inviteSelect + ' WHERE ic.id = ?').bind(now, id.data),
  ]);
  const row = result!.results[0];
  if (!row) return c.json({ ok: false, error: 'not_found' }, 404);
  return c.json({ ok: true, item: inviteItem(row) });
});

adminInviteCodes.delete('/:id', async (c) => {
  const id = positiveId.safeParse(c.req.param('id'));
  if (!id.success) return c.json({ ok: false, error: 'invalid_input' }, 400);
  const db = c.env.DB;
  const [, , removed] = await db.batch([
    db.prepare('DELETE FROM invite_code_modules WHERE invite_code_id = ?').bind(id.data),
    db.prepare('DELETE FROM invite_code_redemptions WHERE invite_code_id = ?').bind(id.data),
    db.prepare('DELETE FROM invite_codes WHERE id = ?').bind(id.data),
  ]);
  if (!removed?.meta.changes) return c.json({ ok: false, error: 'not_found' }, 404);
  return c.json({ ok: true });
});
