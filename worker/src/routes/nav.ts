import { Hono } from 'hono';
import { isMaintainerOrAbove } from '@easytrain/shared';
import type { AppEnv } from '../env';
import { all, first } from '../db';
import { requireUser } from '../guard';
import { moduleScope, scopeClause } from '../scope';

export const nav = new Hono<AppEnv>();

nav.get('/', async (c) => {
  const user = requireUser(c);
  const me = await first<{ id: number; username: string; role: string }>(
    c.env,
    'SELECT id, username, role FROM users WHERE id = ?',
    user.uid,
  );
  const role = me?.role ?? 'learner';
  const scope = scopeClause(await moduleScope(c.env, user.uid));
  const bank = await first<{ n: number }>(
    c.env,
    'SELECT COUNT(*) AS n FROM questions WHERE 1 = 1' + scope.sql,
    ...scope.params,
  );
  const supervision = await first<{ n: number }>(
    c.env,
    `SELECT COUNT(*) AS n FROM supervisor_requests
     WHERE status = 'pending' AND (
       (kind = 'bind' AND (
         (supervisor_id = ? AND requester_id = learner_id)
         OR (learner_id = ? AND requester_id = supervisor_id)
       ))
       OR (kind = 'unbind' AND supervisor_id = ?)
     )`,
    user.uid,
    user.uid,
    user.uid,
  );
  const feedback = isMaintainerOrAbove(role)
    ? await first<{ n: number }>(c.env, "SELECT COUNT(*) AS n FROM question_feedback WHERE status = 'open'")
    : null;
  const learners =
    role === 'admin'
      ? await all<{ id: number; username: string }>(
          c.env,
          'SELECT id, username FROM users WHERE id != ? ORDER BY username LIMIT 8',
          user.uid,
        )
      : await all<{ id: number; username: string }>(
          c.env,
          'SELECT u.id, u.username FROM users u JOIN supervisor_links s ON s.learner_id = u.id WHERE s.supervisor_id = ? ORDER BY u.username LIMIT 8',
          user.uid,
        );
  return c.json({
    ok: true,
    bank_total: bank?.n ?? 0,
    supervision_pending: supervision?.n ?? 0,
    feedback_open: feedback?.n ?? 0,
    learners,
    today: new Date().toLocaleDateString('zh-CN', { year: 'numeric', month: 'long', day: 'numeric' }),
  });
});