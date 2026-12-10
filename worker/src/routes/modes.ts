import { Hono } from 'hono';
import type { AppEnv } from '../env';
import { all, first } from '../db';
import { localDay } from '../domain';
import { requireUser } from '../guard';
import { moduleScope, scopeClause } from '../scope';

export const modes = new Hono<AppEnv>();

modes.get('/', async (c) => {
  const user = requireUser(c);
  const scope = scopeClause(await moduleScope(c.env, user.uid));
  const [review, wrong, favorites, total, types] = await Promise.all([
    first<{ n: number }>(
      c.env,
      'SELECT COUNT(*) AS n FROM review_schedule WHERE user_id = ? AND due_date <= ?',
      user.uid,
      localDay(),
    ),
    first<{ n: number }>(
      c.env,
      'SELECT COUNT(DISTINCT question_id) AS n FROM history WHERE user_id = ? AND correct = 0',
      user.uid,
    ),
    first<{ n: number }>(c.env, 'SELECT COUNT(*) AS n FROM favorites WHERE user_id = ?', user.uid),
    first<{ n: number }>(c.env, 'SELECT COUNT(*) AS n FROM questions WHERE 1 = 1' + scope.sql, ...scope.params),
    all<{ qtype: string; n: number }>(
      c.env,
      'SELECT qtype, COUNT(*) AS n FROM questions WHERE 1 = 1' + scope.sql + ' GROUP BY qtype',
      ...scope.params,
    ),
  ]);
  return c.json({
    ok: true,
    review_due: review?.n ?? 0,
    wrong: wrong?.n ?? 0,
    favorites: favorites?.n ?? 0,
    total: total?.n ?? 0,
    type_counts: Object.fromEntries(types.map((row) => [row.qtype, row.n])),
    modules: await all<{ module: string; n: number }>(
      c.env,
      'SELECT module, COUNT(*) AS n FROM questions WHERE 1 = 1' + scope.sql + ' GROUP BY module ORDER BY n DESC',
      ...scope.params,
    ),
  });
});