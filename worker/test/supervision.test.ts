import { env, SELF } from 'cloudflare:test';
import { expect, it } from 'vitest';
import { COOKIE_NAME, secretOf, signSession, type Session } from '../src/session';

const DB = (env as unknown as { DB: D1Database }).DB;
const base = '/api/supervision';

type User = { id: number; code: string; cookie: string };

async function user(name: string, role: Session['role'] = 'learner', legacy = false): Promise<User> {
  const code = name.toUpperCase().replace(/-/g, '').padEnd(8, '2');
  const inserted = await DB.prepare('INSERT INTO users (username, password_hash, role, invite_code) VALUES (?, ?, ?, ?)')
    .bind(name, 'test-hash', role, code).run();
  const id = Number(inserted.meta.last_row_id);
  const token = await signSession({ uid: id, role: legacy ? 'supervisor' as Session['role'] : role, exp: Date.now() / 1000 + 3600 },
    secretOf(env as unknown as { SECRET_KEY?: string }));
  return { id, code, cookie: COOKIE_NAME + '=' + token };
}

function request(path: string, actor: User, body?: object): Promise<Response> {
  return SELF.fetch('http://example.com' + path, {
    method: body ? 'POST' : 'GET',
    headers: { Cookie: actor.cookie, 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
}

async function proposal(actor: User, body: object): Promise<number> {
  const response = await request(base + '/request', actor, body);
  expect(response.status).toBe(201);
  const result = await response.json<{ id: number; status: string }>();
  expect(result.status).toBe('pending');
  return result.id;
}

function decide(id: number, actor: User, accept: boolean): Promise<Response> {
  return request(base + '/' + id + '/decide', actor, { accept });
}

function access(actor: User, target: User): Promise<Response> {
  return request('/api/learners/' + target.id, actor);
}

it('requires both peers to establish a directed link and keeps reverse links independent', async () => {
  const a = await user('bind-a', 'learner', true);
  const b = await user('bind-b');
  const admin = await user('bind-admin', 'admin');
  const id = await proposal(a, { kind: 'bind', code: b.code, direction: 'outgoing' });
  expect((await access(a, b)).status).toBe(403);
  expect((await decide(id, a, true)).status).toBe(403);
  expect((await decide(id, admin, true)).status).toBe(404);
  expect((await request(base + '/request', b, { kind: 'bind', code: a.code, direction: 'incoming' })).status).toBe(409);
  expect(await (await request('/api/nav', b)).json()).toMatchObject({ supervision_pending: 1 });
  expect(await (await request('/api/nav', a)).json()).toMatchObject({ supervision_pending: 0 });
  expect(await (await request(base, b)).json()).toMatchObject({ requests: [{ id, can_decide: true, can_cancel: false }] });
  expect((await decide(id, b, true)).status).toBe(200);
  expect((await request(base + '/' + id + '/cancel', a, {})).status).toBe(409);
  expect((await access(a, b)).status).toBe(200);
  expect((await access(b, a)).status).toBe(403);
  expect((await access(admin, a)).status).toBe(200);

  const reverse = await proposal(a, { kind: 'bind', code: b.code, direction: 'incoming' });
  expect((await decide(reverse, b, true)).status).toBe(200);
  expect(await (await request(base, a)).json()).toMatchObject({ supervising: [{ id: b.id }], supervisors: [{ id: b.id }] });
  expect((await access(b, a)).status).toBe(200);
  expect((await request(base + '/request', a, { kind: 'unbind', supervisor_id: a.id, learner_id: b.id })).status).toBe(200);
  expect((await access(a, b)).status).toBe(403);
  expect((await access(b, a)).status).toBe(200);
});

it('keeps supervision active until its supervisor accepts an unbind', async () => {
  const a = await user('end-a');
  const b = await user('end-b');
  const outsider = await user('end-c');
  expect((await decide(await proposal(a, { kind: 'bind', code: b.code }), b, true)).status).toBe(200);
  const unbind = { kind: 'unbind', supervisor_id: a.id, learner_id: b.id };
  expect((await request(base + '/request', outsider, unbind)).status).toBe(403);

  const rejected = await proposal(b, unbind);
  expect((await access(a, b)).status).toBe(200);
  expect((await decide(rejected, b, true)).status).toBe(403);
  expect((await decide(rejected, outsider, true)).status).toBe(404);
  expect(await (await request('/api/nav', a)).json()).toMatchObject({ supervision_pending: 1 });
  expect((await decide(rejected, a, false)).status).toBe(200);
  expect((await access(a, b)).status).toBe(200);

  const withdrawn = await proposal(b, unbind);
  expect((await request(base + '/' + withdrawn + '/cancel', a, {})).status).toBe(409);
  expect((await request(base + '/' + withdrawn + '/cancel', b, {})).status).toBe(200);
  expect((await decide(withdrawn, a, true)).status).toBe(409);
  expect((await access(a, b)).status).toBe(200);

  const accepted = await proposal(b, unbind);
  const decisions = await Promise.all([decide(accepted, a, true), decide(accepted, a, true)]);
  expect(decisions.map((result) => result.status).sort()).toEqual([200, 409]);
  expect((await access(a, b)).status).toBe(403);
});

it('lets only one pending bind per direction win when both peers send it at once', async () => {
  const a = await user('race-a');
  const b = await user('race-b');
  const proposals = await Promise.all([
    request(base + '/request', a, { kind: 'bind', code: b.code, direction: 'outgoing' }),
    request(base + '/request', b, { kind: 'bind', code: a.code, direction: 'incoming' }),
  ]);
  expect(proposals.map((result) => result.status).sort()).toEqual([201, 409]);
  const id = (await proposals.find((result) => result.status === 201)!.json<{ id: number }>()).id;
  const [sender, recipient] = proposals[0]?.status === 201 ? [a, b] : [b, a];
  const accept = decide(id, recipient, true);
  const withdraw = request(base + '/' + id + '/cancel', sender, {});
  const [accepted, withdrawn] = await Promise.all([accept, withdraw]);
  expect([accepted.status, withdrawn.status].sort()).toEqual([200, 409]);
  expect((await access(a, b)).status).toBe(accepted.ok ? 200 : 403);
});
