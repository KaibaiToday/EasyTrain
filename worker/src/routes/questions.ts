import { Hono } from 'hono';
import type { AppEnv } from '../env';
import { all, first, run } from '../db';
import { buildFilters, filtersFromQuery, unpack } from '../domain';
import { requireUser } from '../guard';
import { inScope, moduleScope, scopeClause } from '../scope';

export const questions = new Hono<AppEnv>();

const PAGE_SIZE = 20;

questions.get('/', async (c) => {
  const user = requireUser(c);
  const params = new URL(c.req.url).searchParams;
  const scope = params.get('scope') ?? 'all';
  const values = filtersFromQuery(params);
  const { where, params: bound } = buildFilters(values, scope, user.uid);
  const page = Math.max(1, Number(params.get('page') ?? 1));
  // 可见范围：非管理员只看到被授权的模块（没设置过 = 全部）
  const modules = await moduleScope(c.env, user.uid);
  const scopePart = scopeClause(modules, 'q');
  // 没有筛选条件时也要保证 WHERE 存在，否则会拼出 `FROM questions q AND ...`
  const scoped = scopePart.sql ? (where || ' WHERE 1 = 1') + scopePart.sql : where;
  const args = [...bound, ...scopePart.params];
  const total = await first<{ n: number }>(c.env, 'SELECT COUNT(*) AS n FROM questions q' + scoped, ...args);
  const rows = await all<Record<string, unknown>>(
    c.env,
    'SELECT q.id, q.stem, q.qtype, q.module, q.difficulty FROM questions q' + scoped +
      ' ORDER BY q.id LIMIT ? OFFSET ?',
    ...args,
    PAGE_SIZE,
    (page - 1) * PAGE_SIZE,
  );
  const ids = rows.map((row) => Number(row.id));
  let favorites: number[] = [];
  if (ids.length) {
    const marks = ids.map(() => '?').join(',');
    favorites = (
      await all<{ question_id: number }>(
        c.env,
        'SELECT question_id FROM favorites WHERE user_id = ? AND question_id IN (' + marks + ')',
        user.uid,
        ...ids,
      )
    ).map((row) => row.question_id);
  }
  const favoriteSet = new Set(favorites);
  return c.json({
    ok: true,
    page,
    per_page: PAGE_SIZE,
    total: total?.n ?? 0,
    pages: Math.max(1, Math.ceil((total?.n ?? 0) / PAGE_SIZE)),
    scope,
    filters: values,
    items: rows.map((row) => ({
      id: Number(row.id),
      stem: String(row.stem),
      qtype: String(row.qtype),
      module: String(row.module),
      difficulty: String(row.difficulty),
      favorite: favoriteSet.has(Number(row.id)),
    })),
  });
});

questions.get('/:id', async (c) => {
  const user = requireUser(c);
  const id = Number(c.req.param('id'));
  const row = await first<Record<string, unknown>>(c.env, 'SELECT * FROM questions WHERE id = ?', id);
  if (!row) return c.json({ ok: false, error: 'not_found' }, 404);
  const question = unpack(row);
  if (!inScope(await moduleScope(c.env, user.uid), question.module)) {
    return c.json({ ok: false, error: 'not_found' }, 404);
  }
  const favorite = await first<{ n: number }>(
    c.env,
    'SELECT COUNT(*) AS n FROM favorites WHERE user_id = ? AND question_id = ?',
    user.uid,
    id,
  );
  return c.json({
    ok: true,
    question: {
      id: question.id,
      stem: question.stem,
      qtype: question.qtype,
      module: question.module,
      difficulty: question.difficulty,
      options: question.options.map((option, index) => ({
        id: option.id,
        letter: String.fromCharCode(65 + index),
        description: option.description,
      })),
      favorite: (favorite?.n ?? 0) > 0,
    },
  });
});

questions.post('/:id/favorite', async (c) => {
  const user = requireUser(c);
  const id = Number(c.req.param('id'));
  const body = (await c.req.json().catch(() => ({}))) as { on?: boolean };
  if (body.on === false) {
    await run(c.env, 'DELETE FROM favorites WHERE user_id = ? AND question_id = ?', user.uid, id);
    return c.json({ ok: true, favorite: false });
  }
  await run(
    c.env,
    'INSERT INTO favorites (user_id, question_id) VALUES (?, ?) ON CONFLICT(user_id, question_id) DO NOTHING',
    user.uid,
    id,
  );
  return c.json({ ok: true, favorite: true });
});

questions.patch('/:id/tag', async (c) => {
  const user = requireUser(c);
  const id = Number(c.req.param('id'));
  const body = (await c.req.json().catch(() => ({}))) as { tag?: string };
  const tag = String(body.tag ?? '').slice(0, 32);
  await run(c.env, 'UPDATE favorites SET tag = ? WHERE user_id = ? AND question_id = ?', tag, user.uid, id);
  return c.json({ ok: true, tag });
});

questions.post('/:id/feedback', async (c) => {
  const user = requireUser(c);
  const id = Number(c.req.param('id'));
  const body = (await c.req.json().catch(() => ({}))) as { reason?: string; note?: string };
  await run(
    c.env,
    'INSERT INTO question_feedback (user_id, question_id, reason, note) VALUES (?, ?, ?, ?)',
    user.uid,
    id,
    String(body.reason ?? '其他').slice(0, 20),
    String(body.note ?? '').slice(0, 500),
  );
  return c.json({ ok: true }, 201);
});