import { Hono } from 'hono';
import type { AppEnv } from '../env';
import { all, first, run } from '../db';
import { requireUser } from '../guard';

export const supervision = new Hono<AppEnv>();

type Link = { id: number; username: string };
type RequestRow = {
  id: number;
  supervisor_id: number;
  learner_id: number;
  requester_id: number | null;
  kind: 'bind' | 'unbind';
  status: string;
  created_at: string;
  supervisor: string;
  learner: string;
};

function approver(request: RequestRow): number {
  return request.kind === 'unbind' || request.requester_id === request.learner_id
    ? request.supervisor_id
    : request.learner_id;
}

supervision.get('/', async (c) => {
  const { uid } = requireUser(c);
  const me = await first<{ role: string; invite_code: string }>(c.env, 'SELECT role, invite_code FROM users WHERE id = ?', uid);
  if (!me) return c.json({ ok: false, error: 'unauthorized' }, 401);

  const select =
    'SELECT r.id, r.kind, r.status, r.created_at, r.supervisor_id, r.learner_id, r.requester_id, ' +
    'su.username AS supervisor, le.username AS learner FROM supervisor_requests r ' +
    'JOIN users su ON su.id = r.supervisor_id JOIN users le ON le.id = r.learner_id ' +
    'WHERE (r.supervisor_id = ? OR r.learner_id = ?) ';
  const [supervising, supervisors, requests, history] = await Promise.all([
    all<Link>(c.env,
      'SELECT u.id, u.username FROM supervisor_links s JOIN users u ON u.id = s.learner_id ' +
      'WHERE s.supervisor_id = ? ORDER BY u.username', uid),
    all<Link>(c.env,
      'SELECT u.id, u.username FROM supervisor_links s JOIN users u ON u.id = s.supervisor_id ' +
      'WHERE s.learner_id = ? ORDER BY u.username', uid),
    all<RequestRow>(c.env, select + "AND r.status = 'pending' ORDER BY r.id DESC", uid, uid),
    all<RequestRow>(c.env, select + "AND r.status != 'pending' ORDER BY r.id DESC LIMIT 10", uid, uid),
  ]);
  return c.json({
    ok: true,
    role: me.role,
    code: me.role === 'learner' ? me.invite_code : '',
    supervising,
    supervisors,
    requests: requests.map((request) => ({
      ...request,
      can_decide: approver(request) === uid,
      can_cancel: request.requester_id === uid,
    })),
    history,
  });
});

const pendingConflict =
  " ON CONFLICT (supervisor_id, learner_id, kind) WHERE status = 'pending' DO NOTHING";

supervision.post('/request', async (c) => {
  const { uid } = requireUser(c);
  const body = (await c.req.json().catch(() => null)) as {
    kind?: string;
    code?: string;
    direction?: string;
    supervisor_id?: number;
    learner_id?: number;
  } | null;
  if (!body || (body.kind !== 'bind' && body.kind !== 'unbind')) {
    return c.json({ ok: false, error: 'invalid_input' }, 400);
  }

  if (body.kind === 'bind') {
    const me = await first<{ role: string }>(c.env, 'SELECT role FROM users WHERE id = ?', uid);
    if (me?.role !== 'learner') return c.json({ ok: false, error: 'forbidden' }, 403);
    if (body.direction !== undefined && body.direction !== 'outgoing' && body.direction !== 'incoming') {
      return c.json({ ok: false, error: 'invalid_input' }, 400);
    }
    const code = typeof body.code === 'string' ? body.code.trim().toUpperCase().replace(/-/g, '') : '';
    if (!code) return c.json({ ok: false, error: 'code_required' }, 400);
    const targets = await all<{ id: number }>(c.env,
      "SELECT id FROM users WHERE invite_code = ? AND role = 'learner' LIMIT 2", code);
    if (targets.length !== 1) return c.json({ ok: false, error: 'code_not_found' }, 404);
    const target = targets[0]!.id;
    if (target === uid) return c.json({ ok: false, error: 'self_request' }, 400);
    const [supervisorId, learnerId] = body.direction === 'incoming' ? [target, uid] : [uid, target];
    const result = await run(c.env,
      'INSERT INTO supervisor_requests (supervisor_id, learner_id, requester_id, kind) ' +
      "SELECT ?, ?, ?, 'bind' WHERE NOT EXISTS (" +
      'SELECT 1 FROM supervisor_links WHERE supervisor_id = ? AND learner_id = ?) ' +
      "AND EXISTS (SELECT 1 FROM users WHERE id = ? AND role = 'learner') " +
      "AND EXISTS (SELECT 1 FROM users WHERE id = ? AND role = 'learner' AND invite_code = ?)" + pendingConflict,
      supervisorId, learnerId, uid, supervisorId, learnerId, uid, target, code);
    if (result.meta.changes) return c.json({ ok: true, id: Number(result.meta.last_row_id), status: 'pending' }, 201);
    const linked = await first(c.env,
      'SELECT 1 FROM supervisor_links WHERE supervisor_id = ? AND learner_id = ?', supervisorId, learnerId);
    return c.json({ ok: false, error: linked ? 'already_bound' : 'already_pending' }, 409);
  }

  const supervisorId = body.supervisor_id ?? uid;
  const learnerId = body.learner_id ?? 0;
  if (!Number.isSafeInteger(supervisorId) || !Number.isSafeInteger(learnerId) || supervisorId < 1 || learnerId < 1) {
    return c.json({ ok: false, error: 'invalid_input' }, 400);
  }
  if (uid !== supervisorId && uid !== learnerId) return c.json({ ok: false, error: 'forbidden' }, 403);

  const linkWhere = 'WHERE supervisor_id = ? AND learner_id = ?';
  const hasLink = 'EXISTS (SELECT 1 FROM supervisor_links ' + linkWhere + ')';
  const pendingUnbind = linkWhere + " AND kind = 'unbind' AND status = 'pending'";
  if (uid === supervisorId) {
    // The supervisor's own request is approval. Complete a pending unbind if one exists.
    const [, , removed] = await c.env.DB.batch([
      c.env.DB.prepare(
        'INSERT INTO supervisor_requests (supervisor_id, learner_id, requester_id, kind, status) ' +
        "SELECT ?, ?, ?, 'unbind', 'done' WHERE " + hasLink +
        ' AND NOT EXISTS (SELECT 1 FROM supervisor_requests ' + pendingUnbind + ')',
      ).bind(supervisorId, learnerId, uid, supervisorId, learnerId, supervisorId, learnerId),
      c.env.DB.prepare(
        "UPDATE supervisor_requests SET status = 'done', updated_at = CURRENT_TIMESTAMP " + pendingUnbind + ' AND ' + hasLink,
      ).bind(supervisorId, learnerId, supervisorId, learnerId),
      c.env.DB.prepare('DELETE FROM supervisor_links ' + linkWhere).bind(supervisorId, learnerId),
    ]);
    if (!removed?.meta.changes) return c.json({ ok: false, error: 'not_bound' }, 409);
    return c.json({ ok: true, status: 'done' });
  }

  const result = await run(c.env,
    'INSERT INTO supervisor_requests (supervisor_id, learner_id, requester_id, kind) ' +
    "SELECT ?, ?, ?, 'unbind' WHERE " + hasLink + pendingConflict,
    supervisorId, learnerId, uid, supervisorId, learnerId);
  if (result.meta.changes) return c.json({ ok: true, id: Number(result.meta.last_row_id), status: 'pending' }, 201);
  const linked = await first(c.env, 'SELECT 1 FROM supervisor_links ' + linkWhere, supervisorId, learnerId);
  return c.json({ ok: false, error: linked ? 'already_pending' : 'not_bound' }, 409);
});

supervision.post('/:id/decide', async (c) => {
  const { uid } = requireUser(c);
  const id = Number(c.req.param('id'));
  const body = (await c.req.json().catch(() => null)) as { accept?: unknown } | null;
  if (!Number.isSafeInteger(id) || id < 1 || typeof body?.accept !== 'boolean') {
    return c.json({ ok: false, error: 'invalid_input' }, 400);
  }
  const request = await first<RequestRow>(c.env,
    'SELECT * FROM supervisor_requests WHERE id = ? AND (supervisor_id = ? OR learner_id = ?)', id, uid, uid);
  if (!request) return c.json({ ok: false, error: 'not_found' }, 404);
  if (request.status !== 'pending') return c.json({ ok: false, error: 'closed' }, 409);
  if (approver(request) !== uid) return c.json({ ok: false, error: 'forbidden' }, 403);

  const pending = "FROM supervisor_requests WHERE id = ? AND status = 'pending'";
  const update = "UPDATE supervisor_requests SET status = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND status = 'pending'";
  if (!body.accept) {
    const result = await run(c.env, update, 'rejected', id);
    if (!result.meta.changes) return c.json({ ok: false, error: 'closed' }, 409);
    return c.json({ ok: true, status: 'rejected' });
  }

  // Keep the link mutation conditional on this request still being pending inside the batch.
  const mutation = request.kind === 'unbind'
    ? 'DELETE FROM supervisor_links WHERE (supervisor_id, learner_id) IN (SELECT supervisor_id, learner_id ' + pending + ')'
    : 'INSERT INTO supervisor_links (supervisor_id, learner_id) SELECT supervisor_id, learner_id ' + pending + ' ON CONFLICT DO NOTHING';
  const [, updated] = await c.env.DB.batch([
    c.env.DB.prepare(mutation).bind(id),
    c.env.DB.prepare(update).bind('done', id),
  ]);
  if (!updated?.meta.changes) return c.json({ ok: false, error: 'closed' }, 409);
  return c.json({ ok: true, status: 'done' });
});

// Withdraw an unprocessed request. Ending an active relationship follows the unbind flow.
supervision.post('/:id/cancel', async (c) => {
  const { uid } = requireUser(c);
  const id = Number(c.req.param('id'));
  if (!Number.isSafeInteger(id) || id < 1) return c.json({ ok: false, error: 'invalid_input' }, 400);
  const result = await run(c.env,
    "UPDATE supervisor_requests SET status = 'cancelled', updated_at = CURRENT_TIMESTAMP " +
    "WHERE id = ? AND requester_id = ? AND status = 'pending'", id, uid);
  if (!result.meta.changes) return c.json({ ok: false, error: 'not_pending' }, 409);
  return c.json({ ok: true });
});

supervision.post('/code', async (c) => {
  const { uid } = requireUser(c);
  const me = await first<{ role: string }>(c.env, 'SELECT role FROM users WHERE id = ?', uid);
  if (me?.role !== 'learner') return c.json({ ok: false, error: 'forbidden' }, 403);
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const code = Array.from(crypto.getRandomValues(new Uint8Array(8)))
      .map((byte) => alphabet[byte % alphabet.length])
      .join('');
    const result = await run(c.env,
      "UPDATE users SET invite_code = ? WHERE id = ? AND role = 'learner' " +
      'AND NOT EXISTS (SELECT 1 FROM users WHERE invite_code = ?)', code, uid, code);
    if (result.meta.changes) return c.json({ ok: true, code });
  }
  return c.json({ ok: false, error: 'code_unavailable' }, 503);
});
