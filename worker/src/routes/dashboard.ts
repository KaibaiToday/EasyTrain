import { Hono } from 'hono';
import type { AppEnv } from '../env';
import { all, first } from '../db';
import { localDay } from '../domain';
import { requireUser } from '../guard';
import { moduleScope, scopeClause } from '../scope';

export const dashboard = new Hono<AppEnv>();

dashboard.get('/', async (c) => {
  const user = requireUser(c);
  // 统计只算这个用户能看到的题
  const scope = scopeClause(await moduleScope(c.env, user.uid));
  const [total, answered, attempts, correct, wrong, due, types, modules, recent] = await Promise.all([
    first<{ n: number }>(c.env, 'SELECT COUNT(*) AS n FROM questions WHERE 1 = 1' + scope.sql, ...scope.params),
    first<{ n: number }>(c.env, 'SELECT COUNT(DISTINCT question_id) AS n FROM history WHERE user_id = ?', user.uid),
    first<{ n: number }>(c.env, 'SELECT COUNT(*) AS n FROM history WHERE user_id = ?', user.uid),
    first<{ n: number }>(c.env, 'SELECT COALESCE(SUM(correct), 0) AS n FROM history WHERE user_id = ?', user.uid),
    first<{ n: number }>(
      c.env,
      'SELECT COUNT(DISTINCT question_id) AS n FROM history WHERE user_id = ? AND correct = 0',
      user.uid,
    ),
    first<{ n: number }>(
      c.env,
      'SELECT COUNT(*) AS n FROM review_schedule WHERE user_id = ? AND due_date <= ?',
      user.uid,
      localDay(),
    ),
    all<{ qtype: string; n: number }>(
      c.env,
      'SELECT qtype, COUNT(*) AS n FROM questions WHERE 1 = 1' + scope.sql + ' GROUP BY qtype',
      ...scope.params,
    ),
    all<{ module: string; n: number }>(
      c.env,
      'SELECT module, COUNT(*) AS n FROM questions WHERE 1 = 1' + scope.sql + ' GROUP BY module ORDER BY n DESC',
      ...scope.params,
    ),
    all<Record<string, unknown>>(
      c.env,
      'SELECT id, mode, start_time, duration, score FROM exam_sessions WHERE user_id = ? AND completed = 1 ORDER BY id DESC LIMIT 3',
      user.uid,
    ),
  ]);
  const groups = await Promise.all([
    all<{ name: string; n: number; accuracy: number }>(
      c.env,
      'SELECT q.module AS name, COUNT(*) AS n, ROUND(100.0 * SUM(h.correct) / COUNT(*)) AS accuracy FROM history h JOIN questions q ON q.id = h.question_id WHERE h.user_id = ? GROUP BY q.module ORDER BY n DESC LIMIT 6',
      user.uid,
    ),
    all<{ name: string; n: number; accuracy: number }>(
      c.env,
      'SELECT q.difficulty AS name, COUNT(*) AS n, ROUND(100.0 * SUM(h.correct) / COUNT(*)) AS accuracy FROM history h JOIN questions q ON q.id = h.question_id WHERE h.user_id = ? GROUP BY q.difficulty ORDER BY n DESC LIMIT 6',
      user.uid,
    ),
  ]);
  const worst = await all<{ id: number; stem: string; n: number }>(
    c.env,
    'SELECT q.id, q.stem, COUNT(*) AS n FROM history h JOIN questions q ON q.id = h.question_id WHERE h.user_id = ? AND h.correct = 0 GROUP BY q.id ORDER BY n DESC LIMIT 5',
    user.uid,
  );
  const bankTotal = total?.n ?? 0;
  const answeredCount = answered?.n ?? 0;
  const attemptCount = attempts?.n ?? 0;
  return c.json({
    ok: true,
    stats: {
      total: bankTotal,
      answered: answeredCount,
      attempts: attemptCount,
      accuracy: attemptCount ? Math.round(((correct?.n ?? 0) / attemptCount) * 100) : 0,
      wrong: wrong?.n ?? 0,
      due: due?.n ?? 0,
      progress: bankTotal ? Math.round((answeredCount / bankTotal) * 100) : 0,
    },
    type_counts: Object.fromEntries(types.map((row) => [row.qtype, row.n])),
    module_counts: modules,
    groups: { module: groups[0], difficulty: groups[1] },
    worst,
    recent,
  });
});