import { Hono } from 'hono';
import type { AppEnv } from '../env';
import { all, first } from '../db';
import { requireUser } from '../guard';
import { moduleScope, scopeClause } from '../scope';

export const learners = new Hono<AppEnv>();

learners.get('/:id', async (c) => {
  const user = requireUser(c);
  const id = Number(c.req.param('id'));
  const me = await first<{ role: string }>(c.env, 'SELECT role FROM users WHERE id = ?', user.uid);
  if (me?.role !== 'admin') {
    const allowed = me && await first(
      c.env,
      'SELECT 1 AS ok FROM supervisor_links WHERE supervisor_id = ? AND learner_id = ?',
      user.uid,
      id,
    );
    if (!allowed) return c.json({ ok: false, error: 'forbidden' }, 403);
  }
  const target = await first<{ id: number; username: string; role: string }>(
    c.env,
    'SELECT id, username, role FROM users WHERE id = ?',
    id,
  );
  if (!target) return c.json({ ok: false, error: 'not_found' }, 404);
  // 题库总数按“被查看的人”的可见范围算，否则进度会永远到不了 100%
  const scope = scopeClause(await moduleScope(c.env, Number(target.id)));
  const [total, answered, attempts, correct, wrong, due] = await Promise.all([
    first<{ n: number }>(c.env, 'SELECT COUNT(*) AS n FROM questions WHERE 1 = 1' + scope.sql, ...scope.params),
    first<{ n: number }>(c.env, 'SELECT COUNT(DISTINCT question_id) AS n FROM history WHERE user_id = ?', id),
    first<{ n: number }>(c.env, 'SELECT COUNT(*) AS n FROM history WHERE user_id = ?', id),
    first<{ n: number }>(c.env, 'SELECT COALESCE(SUM(correct), 0) AS n FROM history WHERE user_id = ?', id),
    first<{ n: number }>(c.env, 'SELECT COUNT(DISTINCT question_id) AS n FROM history WHERE user_id = ? AND correct = 0', id),
    first<{ n: number }>(c.env, 'SELECT COUNT(*) AS n FROM review_schedule WHERE user_id = ?', id),
  ]);
  const sessions = await all<Record<string, unknown>>(
    c.env,
    'SELECT s.id, s.mode, s.started_at, COUNT(h.id) AS answered, COALESCE(SUM(h.correct), 0) AS correct ' +
      'FROM practice_sessions s LEFT JOIN history h ON h.session_id = s.id ' +
      'WHERE s.user_id = ? AND s.ended_at IS NOT NULL GROUP BY s.id ORDER BY s.id DESC LIMIT 10',
    id,
  );
  return c.json({
    ok: true,
    user: target,
    stats: {
      total: total?.n ?? 0,
      answered: answered?.n ?? 0,
      attempts: attempts?.n ?? 0,
      accuracy: attempts?.n ? Math.round(((correct?.n ?? 0) / attempts.n) * 100) : 0,
      wrong: wrong?.n ?? 0,
      due: due?.n ?? 0,
    },
    sessions: sessions.map((row) => ({
      id: Number(row.id),
      mode: String(row.mode),
      started_at: String(row.started_at),
      answered: Number(row.answered),
      correct: Number(row.correct),
    })),
  });
});