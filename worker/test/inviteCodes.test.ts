import { env, SELF } from 'cloudflare:test';
import { expect, it } from 'vitest';
import type { Env } from '../src/env';
import { COOKIE_NAME, secretOf, signSession, type Session } from '../src/session';

const bindings = env as unknown as Env;
const db = bindings.DB;
const adminPath = '/api/admin/invite-codes';
const userPath = '/api/invite-codes';

async function user(username: string, role: Session['role'] = 'learner') {
  const inserted = await db.prepare('INSERT INTO users (username, password_hash, role) VALUES (?, ?, ?)')
    .bind(username, 'test-hash', role).run();
  const id = Number(inserted.meta.last_row_id);
  const token = await signSession({ uid: id, role, exp: Date.now() / 1000 + 3600 }, secretOf(bindings));
  return { id, cookie: COOKIE_NAME + '=' + token };
}

type User = Awaited<ReturnType<typeof user>>;

function request(path: string, user?: User, body?: object, method = body ? 'POST' : 'GET', ip?: string) {
  const headers = new Headers({ 'Content-Type': 'application/json' });
  if (user) headers.set('Cookie', user.cookie);
  if (ip) headers.set('CF-Connecting-IP', ip);
  return SELF.fetch('http://example.com' + path, {
    method, headers, body: body ? JSON.stringify(body) : undefined,
  });
}

async function question(module: string) {
  await db.prepare('INSERT INTO questions (stem, module) VALUES (?, ?)').bind('Question', module).run();
}

function create(owner: User, code: string | undefined, modules: string[], maxRedemptions: number | null = null) {
  return request(adminPath, owner, { code, label: 'New learners', modules, maxRedemptions });
}

function redeem(actor: User, code: string, ip?: string) {
  return request(userPath + '/redeem', actor, { code }, 'POST', ip);
}

it('validates exact codes and module scope, and keeps full codes out of the list', async () => {
  const admin = await user('codes-admin', 'admin');
  const learner = await user('codes-learner');
  await question('invite-validate');
  expect((await request(userPath + '/redeem', undefined, { code: '00000000' })).status).toBe(401);
  expect((await create(learner, '00000000', ['invite-validate'])).status).toBe(403);
  for (const code of ['0000000', '000000000', '0000000!', '0000000Ａ', '0000000 ', '0000000\n']) {
    expect((await create(admin, code, ['invite-validate'])).status).toBe(400);
    expect((await redeem(learner, code)).status).toBe(400);
  }
  expect((await create(admin, '00000000', ['*'])).status).toBe(400);
  expect(await (await create(admin, '00000000', ['not-a-module'])).json()).toMatchObject({ error: 'invalid_modules' });
  const created = await create(admin, '00000000', ['invite-validate']);
  expect(created.status).toBe(201);
  expect(await created.json()).toMatchObject({ code: '00000000', item: { modules: ['invite-validate'] } });
  expect(await (await create(admin, '00000000', ['invite-validate'])).json()).toMatchObject({ error: 'code_taken' });
  const random = await create(admin, undefined, ['invite-validate']);
  expect(random.status).toBe(201);
  expect(await random.json()).toMatchObject({ code: expect.stringMatching(/^[A-Za-z0-9]{8}$/) });
  const list = await (await request(adminPath + '?status=active&limit=1', admin)).json<{ items: object[]; nextCursor: string }>();
  expect(list.items).toHaveLength(1);
  expect(list.items[0]).not.toHaveProperty('code');
  expect(await (await request(adminPath + '?limit=1&cursor=' + list.nextCursor, admin)).json()).toMatchObject({
    items: [{ maskedCode: '••••••00' }], nextCursor: null,
  });
});

it('adds only missing modules, reflects permission changes and returns history on retry', async () => {
  const admin = await user('scope-admin', 'admin');
  const learner = await user('scope-learner');
  const covered = await user('scope-covered');
  await Promise.all([question('invite-existing'), question('invite-new')]);
  await db.prepare('INSERT INTO user_scopes (user_id, module) VALUES (?, ?), (?, ?)')
    .bind(learner.id, 'invite-existing', covered.id, '*').run();
  const response = await create(admin, 'Ab09Xy72', ['invite-existing', 'invite-new'], 1);
  expect(response.status).toBe(201);
  const { item } = await response.json<{ item: { id: number } }>();
  expect(await (await request(adminPath + '?limit=1', admin)).json()).toMatchObject({
    items: [{ id: item.id, modules: ['invite-existing', 'invite-new'] }],
  });
  const dashboard = () => request('/api/dashboard', learner);
  expect(await (await dashboard()).json()).toMatchObject({ stats: { total: 1 } });
  expect(await (await redeem(learner, 'ab09Xy72')).json()).toMatchObject({ error: 'invalid_code' });
  expect(await (await redeem(covered, 'Ab09Xy72')).json()).toMatchObject({ status: 'already_has_access' });
  const results = await Promise.all([redeem(learner, 'Ab09Xy72'), redeem(learner, 'Ab09Xy72')]);
  const replies = await Promise.all(results.map((result) => result.json<{ status: string; redemption: object }>()));
  expect(replies.map((reply) => reply.status).sort()).toEqual(['already_redeemed', 'redeemed']);
  expect(replies[0]!.redemption).toEqual(replies[1]!.redemption);
  expect(replies[0]!.redemption).toMatchObject({ grantedModules: ['invite-new'] });
  expect(await (await dashboard()).json()).toMatchObject({ stats: { total: 2 } });
  expect(await (await request(userPath + '/redemptions', learner)).json()).toMatchObject({ items: [replies[0]!.redemption] });
  expect(await (await request(userPath + '/redemptions', covered)).json()).toMatchObject({ items: [] });
  expect(await (await request(adminPath + '/' + item.id + '/redemptions', admin)).json()).toMatchObject({
    items: [{ ...replies[0]!.redemption, userId: learner.id, username: 'scope-learner' }],
  });
  await request('/api/admin/users/' + learner.id + '/scope', admin, { modules: ['invite-existing'] }, 'PUT');
  const disable = () => request(adminPath + '/' + item.id + '/disable', admin, {});
  const disabled = await (await disable()).json();
  expect(disabled).toMatchObject({ item: { status: 'disabled', redemptionCount: 1 } });
  expect(await (await disable()).json()).toEqual(disabled);
  expect(await (await redeem(covered, 'Ab09Xy72')).json()).toMatchObject({ error: 'disabled' });
  expect(await (await redeem(learner, 'Ab09Xy72')).json()).toMatchObject({ status: 'already_redeemed' });
  expect(await (await dashboard()).json()).toMatchObject({ stats: { total: 1 } });
});

it('only grants one final seat under concurrency and rejects expired codes', async () => {
  const admin = await user('race-admin', 'admin');
  const a = await user('race-a');
  const b = await user('race-b');
  await question('invite-race');
  expect((await create(admin, 'Race0001', ['invite-race'], 1)).status).toBe(201);
  const responses = await Promise.all([redeem(a, 'Race0001'), redeem(b, 'Race0001')]);
  expect(responses.map((result) => result.status).sort()).toEqual([200, 409]);
  expect(await responses.find((result) => result.status === 409)!.json()).toMatchObject({ error: 'exhausted' });
  const scopes = await db.prepare('SELECT user_id FROM user_scopes WHERE module = ?').bind('invite-race').all();
  expect(scopes.results).toHaveLength(1);
  const expiry = await request(adminPath, admin, {
    code: 'Race0002', label: 'Expires', modules: ['invite-race'], expiresAt: '2099-12-09T18:40:00+08:00',
  });
  expect(expiry.status).toBe(201);
  const { item } = await expiry.json<{ item: { id: number; expiresAt: string } }>();
  expect(item.expiresAt).toBe('2099-12-09T10:40:00.000Z');
  await db.prepare('UPDATE invite_codes SET expires_at = ? WHERE id = ?').bind(Date.now() - 1, item.id).run();
  expect(await (await redeem(a, 'Race0002')).json()).toMatchObject({ error: 'expired' });
});

it('rate limits valid-shaped attempts by both account and IP', async () => {
  const learner = await user('limited');
  const second = await user('limited-second');
  const third = await user('limited-third');
  expect((await redeem(second, 'NoSuch01', '192.0.2.20')).status).toBe(404);
  // Keep the test away from a minute boundary without changing the application clock.
  const now = Math.floor(Date.now() / 60_000) + 1;
  const ip = await db.prepare('SELECT bucket FROM invite_code_attempts WHERE bucket LIKE ? LIMIT 1').bind('ip:%').first<string>('bucket');
  expect(ip).toMatch(/^ip:/);
  await db.prepare('UPDATE invite_code_attempts SET window = ?, attempts = 60 WHERE bucket = ?').bind(now, ip).run();
  expect((await redeem(third, 'NoSuch01', '192.0.2.20')).status).toBe(429);

  await db.prepare('INSERT INTO invite_code_attempts (bucket, window, attempts) VALUES (?, ?, ?)')
    .bind('user:' + learner.id, now, 10).run();
  const response = await redeem(learner, 'NoSuch01', '192.0.2.10');
  expect(response.status).toBe(429);
  expect(Number(response.headers.get('Retry-After'))).toBeGreaterThan(0);
  expect(await response.json()).toMatchObject({ error: 'rate_limited' });
});

it('shares invite codes across maintainer and admin, and supports deletion without revoking unlocked scopes', async () => {
  const admin = await user('shared-admin', 'admin');
  const m1 = await user('shared-m1', 'maintainer');
  const m2 = await user('shared-m2', 'maintainer');
  const learner = await user('shared-learner');
  await question('invite-shared-a');
  await question('invite-shared-b');

  // maintainer1 creates a code; maintainer2 & admin can list, inspect redemptions, disable, and delete it
  const m1Created = await create(m1, 'Share001', ['invite-shared-a'], 2);
  expect(m1Created.status).toBe(201);
  const { item: m1Item } = await m1Created.json<{ item: { id: number } }>();

  // maintainer redeeming an active code gets already_has_access without consuming a seat
  expect(await (await redeem(m2, 'Share001')).json()).toMatchObject({ ok: true, status: 'already_has_access' });

  // learner redeems it
  expect(await (await redeem(learner, 'Share001')).json()).toMatchObject({
    ok: true, status: 'redeemed', redemption: { grantedModules: ['invite-shared-a'] },
  });

  // maintainer2 sees maintainer1's code & redemptions
  const m2List = await (await request(adminPath + '?limit=50', m2)).json<{ items: { id: number; redemptionCount: number }[] }>();
  expect(m2List.items.find((entry) => entry.id === m1Item.id)).toMatchObject({ id: m1Item.id, redemptionCount: 1 });
  expect(await (await request(adminPath + '/' + m1Item.id + '/redemptions', m2)).json()).toMatchObject({
    items: [{ userId: learner.id, username: 'shared-learner' }],
  });

  // admin sees & disables maintainer1's code
  const adminList = await (await request(adminPath + '?limit=50', admin)).json<{ items: { id: number }[] }>();
  expect(adminList.items.some((entry) => entry.id === m1Item.id)).toBe(true);
  expect((await request(adminPath + '/' + m1Item.id + '/disable', admin, {})).status).toBe(200);

  // learner cannot delete invite codes
  expect((await request(adminPath + '/' + m1Item.id, learner, undefined, 'DELETE')).status).toBe(403);

  // maintainer2 deletes maintainer1's code; modules & redemptions are removed, but learner keeps user_scopes
  expect((await request(adminPath + '/' + m1Item.id, m2, undefined, 'DELETE')).status).toBe(200);
  expect((await request(adminPath + '/' + m1Item.id, m2, undefined, 'DELETE')).status).toBe(404);
  expect((await redeem(learner, 'Share001')).status).toBe(404);
  const scopeRow = await db.prepare('SELECT module FROM user_scopes WHERE user_id = ? AND module = ?')
    .bind(learner.id, 'invite-shared-a').first<{ module: string }>();
  expect(scopeRow?.module).toBe('invite-shared-a');

  // admin creates a code; maintainer1 can see, disable, and delete it
  const adminCreated = await create(admin, 'Share002', ['invite-shared-b']);
  expect(adminCreated.status).toBe(201);
  const { item: adminItem } = await adminCreated.json<{ item: { id: number } }>();
  expect((await request(adminPath + '/' + adminItem.id + '/disable', m1, {})).status).toBe(200);
  expect((await request(adminPath + '/' + adminItem.id, m1, undefined, 'DELETE')).status).toBe(200);
});
