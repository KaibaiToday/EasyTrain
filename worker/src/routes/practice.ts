import { Hono } from 'hono';
import type { AppEnv } from '../env';
import { all, first } from '../db';
import { gradedPayload, grade, localDay, reviewPlan, shuffle, unpack, type Question } from '../domain';
import { requireUser } from '../guard';
import { inScope, moduleScope, scopeClause } from '../scope';

export const practice = new Hono<AppEnv>();

type StoredQuestion = Question;

async function ensureSession(c: Parameters<typeof requireUser>[0], mode: string): Promise<number> {
  const user = requireUser(c);
  const open = await first<{ id: number }>(
    c.env,
    'SELECT id FROM practice_sessions WHERE user_id = ? AND mode = ? AND ended_at IS NULL ORDER BY id DESC LIMIT 1',
    user.uid,
    mode,
  );
  if (open) return open.id;
  const now = new Date().toISOString();
  const result = await c.env.DB.prepare(
    'INSERT INTO practice_sessions (user_id, mode, started_at, last_at) VALUES (?, ?, ?, ?)',
  )
    .bind(user.uid, mode, now, now)
    .run();
  return Number(result.meta.last_row_id);
}

type PracticeFilter = { module?: string; modules?: string[]; type?: string };

/** 请求里的模块参数：兼容单数 module 与复数 modules（数组或逗号串）。 */
function pickModules(raw: unknown): string[] {
  const list = Array.isArray(raw) ? raw : typeof raw === 'string' && raw ? raw.split(',') : [];
  return [...new Set(list.map((value) => String(value ?? '').trim()).filter(Boolean))].slice(0, 50);
}

function extraClause(filter: PracticeFilter): { sql: string; params: unknown[] } {
  const parts: string[] = [];
  const params: unknown[] = [];
  const modules = filter.modules?.length ? filter.modules : filter.module ? [filter.module] : [];
  if (modules.length === 1) {
    parts.push('q.module = ?');
    params.push(modules[0]);
  } else if (modules.length > 1) {
    parts.push(`q.module IN (${modules.map(() => '?').join(',')})`);
    params.push(...modules);
  }
  if (filter.type) {
    parts.push('q.qtype = ?');
    params.push(filter.type);
  }
  return { sql: parts.length ? ' AND ' + parts.join(' AND ') : '', params };
}

/**
 * 顺序练习的进度键：不同模块/题型筛选各自记住做到第几题，互不污染。
 * 旧客户端不带筛选参数（键为 `all`），进度与历史行为兼容。
 */
function sequentialScopeKey(filter: PracticeFilter): string {
  const modules = filter.modules?.length ? filter.modules : filter.module ? [filter.module] : [];
  const base = modules.length ? [...modules].sort().join(',') : 'all';
  return filter.type ? base + '|' + filter.type : base;
}

/** 按模式取题 id；exclude 用于预取去重，filter 用于模块/题型练习。 */
async function pickIds(
  c: Parameters<typeof requireUser>[0],
  mode: string,
  limit: number,
  exclude: number[],
  filter: PracticeFilter = {},
): Promise<number[]> {
  const user = requireUser(c);
  const marks = exclude.length ? ' AND q.id NOT IN (' + exclude.map(() => '?').join(',') + ')' : '';
  // 出题只在该用户可见的模块内
  const modules = await moduleScope(c.env, user.uid);
  const scope = scopeClause(modules, 'q');
  const base0 = extraClause(filter);
  const extra = { sql: base0.sql + scope.sql, params: [...base0.params, ...scope.params] };
  const base = { sql: '', params: [] as unknown[] };
  // WHERE 永远以 `1 = 1` 起头，避免 conds/marks/extra 全空时拼出 `FROM questions q AND ...`
  const whereOf = (conds: string[]): string =>
    ' WHERE 1 = 1' + (conds.length ? ' AND ' + conds.join(' AND ') : '') + marks + extra.sql;
  switch (mode) {
    case 'wrong':
      base.sql =
        'SELECT q.id FROM questions q JOIN history h ON h.question_id = q.id' +
        whereOf(['h.user_id = ?', 'h.correct = 0']) +
        ' GROUP BY q.id ORDER BY MAX(h.timestamp) DESC LIMIT ?';
      base.params = [user.uid, ...exclude, ...extra.params, limit];
      break;
    case 'favorites':
      base.sql =
        'SELECT q.id FROM questions q JOIN favorites f ON f.question_id = q.id' +
        whereOf(['f.user_id = ?']) + ' ORDER BY f.id DESC LIMIT ?';
      base.params = [user.uid, ...exclude, ...extra.params, limit];
      break;
    case 'review':
      base.sql =
        'SELECT q.id FROM questions q JOIN review_schedule r ON r.question_id = q.id' +
        whereOf(['r.user_id = ?', 'r.due_date <= ?']) + ' ORDER BY r.due_date LIMIT ?';
      base.params = [user.uid, localDay(), ...exclude, ...extra.params, limit];
      break;
    case 'sequential': {
      const scopeKey = sequentialScopeKey(filter);
      const progress = await first<{ qid: number | null }>(
        c.env,
        'SELECT qid FROM seq_progress WHERE user_id = ? AND scope = ?',
        user.uid,
        scopeKey,
      );
      const after = Number(progress?.qid ?? 0);
      base.sql = 'SELECT q.id FROM questions q' + whereOf(['q.id > ?']) + ' ORDER BY q.id LIMIT ?';
      base.params = [after, ...exclude, ...extra.params, limit];
      if (after > 0) {
        const rows = await all<{ id: number }>(c.env, base.sql, ...base.params);
        if (rows.length) return rows.map((row) => row.id);
      }
      base.sql = 'SELECT q.id FROM questions q' + whereOf([]) + ' ORDER BY q.id LIMIT ?';
      base.params = [...exclude, ...extra.params, limit];
      break;
    }
    default:
      base.sql = 'SELECT q.id FROM questions q' + whereOf([]) + ' ORDER BY RANDOM() LIMIT ?';
      base.params = [...exclude, ...extra.params, limit];
  }
  const rows = await all<{ id: number }>(c.env, base.sql, ...base.params);
  return rows.map((row) => Number(row.id));
}

async function loadQuestions(c: Parameters<typeof requireUser>[0], ids: number[]): Promise<StoredQuestion[]> {
  if (!ids.length) return [];
  const marks = ids.map(() => '?').join(',');
  const rows = await all<Record<string, unknown>>(
    c.env,
    'SELECT id, stem, qtype, module, difficulty, explanation, payload FROM questions WHERE id IN (' + marks + ')',
    ...ids,
  );
  const byId = new Map(rows.map((row) => [Number(row.id), unpack(row)]));
  return ids.map((id) => byId.get(id)).filter((row): row is StoredQuestion => Boolean(row));
}

async function openSession(c: Parameters<typeof requireUser>[0], uid: number, mode?: string): Promise<number> {
  const row = mode
    ? await first<{ id: number }>(
        c.env,
        'SELECT id FROM practice_sessions WHERE user_id = ? AND mode = ? AND ended_at IS NULL ORDER BY id DESC LIMIT 1',
        uid,
        mode,
      )
    : await first<{ id: number }>(
        c.env,
        'SELECT id FROM practice_sessions WHERE user_id = ? AND ended_at IS NULL ORDER BY id DESC LIMIT 1',
        uid,
      );
  return Number(row?.id ?? 0);
}

async function sessionAnswered(c: Parameters<typeof requireUser>[0], sessionId: number): Promise<number> {
  if (!sessionId) return 0;
  const row = await first<{ n: number }>(
    c.env,
    'SELECT COUNT(*) AS n FROM history WHERE session_id = ?',
    sessionId,
  );
  return row?.n ?? 0;
}

function item(question: StoredQuestion, position: number, total: number, uid: number) {
  return {
    qid: question.id,
    stem: question.stem,
    qtype: question.qtype,
    module: question.module,
    difficulty: question.difficulty,
    position,
    total,
    options: question.options.map((option, index) => ({
      id: option.id,
      letter: String.fromCharCode(65 + index),
      description: option.description,
    })),
    draft: 'practice-' + uid + '-' + question.id,
  };
}

practice.post('/start', async (c) => {
  const user = requireUser(c);
  const body = (await c.req.json().catch(() => ({}))) as { mode?: string; module?: string; modules?: unknown; type?: string };
  const mode = String(body.mode ?? 'random');
  const filter: PracticeFilter = { module: body.module, modules: pickModules(body.modules), type: body.type };
  const session = await ensureSession(c, mode);
  const ids = await pickIds(c, mode, 3, [], filter);
  const questions = await loadQuestions(c, ids);
  return c.json({
    ok: true,
    session,
    mode,
    answered: await sessionAnswered(c, session),
    items: questions.map((question, index) => item(question, index + 1, ids.length, user.uid)),
  });
});

practice.get('/question/:id', async (c) => {
  const user = requireUser(c);
  const id = Number(c.req.param('id'));
  if (!Number.isFinite(id)) return c.json({ ok: false, error: 'not_found' }, 404);
  const [question] = await loadQuestions(c, [id]);
  if (!question) return c.json({ ok: false, error: 'not_found' }, 404);
  const modules = await moduleScope(c.env, user.uid);
  if (!inScope(modules, question.module)) return c.json({ ok: false, error: 'not_found' }, 404);
  const filter = {
    module: c.req.query('module') ?? '',
    modules: pickModules(c.req.query('modules') ?? ''),
    type: c.req.query('type') ?? '',
  };
  const clauses: string[] = [];
  const params: unknown[] = [];
  const moduleFilter = filter.modules.length ? filter.modules : filter.module ? [filter.module] : [];
  if (moduleFilter.length === 1) {
    clauses.push('module = ?');
    params.push(moduleFilter[0]);
  } else if (moduleFilter.length > 1) {
    clauses.push(`module IN (${moduleFilter.map(() => '?').join(',')})`);
    params.push(...moduleFilter);
  }
  if (filter.type) {
    clauses.push('qtype = ?');
    params.push(filter.type);
  }
  const scope = scopeClause(modules);
  if (scope.sql) {
    clauses.push(scope.sql.replace(/^ AND /, ''));
    params.push(...scope.params);
  }
  const total = await first<{ n: number }>(
    c.env,
    'SELECT COUNT(*) AS n FROM questions' + (clauses.length ? ' WHERE ' + clauses.join(' AND ') : ''),
    ...params,
  );
  const mode = c.req.query('mode') ?? 'single';
  const session = await openSession(c, user.uid, mode);
  return c.json({
    ok: true,
    mode,
    session,
    answered: await sessionAnswered(c, session),
    item: item(question, 1, total?.n ?? 1, user.uid),
  });
});

practice.post('/batch', async (c) => {
  const user = requireUser(c);
  const body = (await c.req.json().catch(() => ({}))) as {
    mode?: string;
    count?: number;
    exclude?: number[];
    module?: string;
    modules?: unknown;
    type?: string;
  };
  const mode = String(body.mode ?? 'random');
  const count = Math.min(4, Math.max(1, Number(body.count ?? 2)));
  const exclude = (body.exclude ?? []).map(Number).filter(Number.isFinite);
  const ids = await pickIds(c, mode, count, exclude, { module: body.module, modules: pickModules(body.modules), type: body.type });
  const questions = await loadQuestions(c, ids);
  return c.json({ ok: true, mode, items: questions.map((question, index) => item(question, index + 1, ids.length, user.uid)) });
});

practice.post('/answer', async (c) => {
  const user = requireUser(c);
  const body = (await c.req.json().catch(() => ({}))) as {
    qid?: number;
    answer?: unknown;
    mode?: string;
    client_id?: string;
    elapsed_ms?: number;
    module?: string;
    modules?: unknown;
    type?: string;
  };
  const qid = Number(body.qid);
  if (!Number.isFinite(qid)) return c.json({ ok: false, error: 'bad_qid' }, 400);
  const values = (Array.isArray(body.answer) ? body.answer : [body.answer]).map(String).filter((value) => value.trim());
  if (!values.length) return c.json({ ok: false, error: 'empty_answer' }, 400);
  const mode = String(body.mode ?? 'single').slice(0, 32);
  const clientId = String(body.client_id ?? '').slice(0, 64);
  const elapsed = Math.min(1_800_000, Math.max(0, Math.round(Number(body.elapsed_ms ?? 0))));

  const [question] = await loadQuestions(c, [qid]);
  if (!question) return c.json({ ok: false, error: 'not_found' }, 404);
  if (!inScope(await moduleScope(c.env, user.uid), question.module)) {
    return c.json({ ok: false, error: 'not_found' }, 404);
  }

  if (clientId) {
    const existing = await first<Record<string, unknown>>(
      c.env,
      'SELECT * FROM history WHERE user_id = ? AND client_id = ?',
      user.uid,
      clientId,
    );
    if (existing) {
      return c.json({
        ...gradedPayload(question, String(existing.user_answer), Number(existing.correct)),
        ok: true,
        history_id: Number(existing.id),
        duplicate: true,
      });
    }
  }

  const session = await ensureSession(c, mode);
  const recent = await first<Record<string, unknown>>(
    c.env,
    "SELECT * FROM history WHERE user_id = ? AND question_id = ? AND timestamp >= datetime('now', '-15 seconds') ORDER BY id DESC LIMIT 1",
    user.uid,
    qid,
  );
  if (recent) {
    return c.json({
      ...gradedPayload(question, String(recent.user_answer), Number(recent.correct)),
      ok: true,
      history_id: Number(recent.id),
      duplicate: true,
    });
  }

  const { userAnswer, correct } = grade(question, values);
  if (!userAnswer) return c.json({ ok: false, error: 'empty_answer' }, 400);

  const plan = reviewPlan(
    await first<{ interval_days: number; ease: number; reps: number; lapses: number }>(
      c.env,
      'SELECT interval_days, ease, reps, lapses FROM review_schedule WHERE user_id = ? AND question_id = ?',
      user.uid,
      qid,
    ),
    Boolean(correct),
    localDay(),
  );
  const now = new Date().toISOString();

  const results = await c.env.DB.batch([
    c.env.DB.prepare(
      'INSERT INTO history (user_id, question_id, user_answer, correct, session_id, elapsed, client_id) VALUES (?, ?, ?, ?, ?, ?, ?)',
    ).bind(user.uid, qid, userAnswer, correct, session, elapsed, clientId),
    c.env.DB.prepare('UPDATE practice_sessions SET last_at = ? WHERE id = ?').bind(now, session),
    c.env.DB.prepare('DELETE FROM option_orders WHERE user_id = ? AND question_id = ?').bind(user.uid, qid),
    c.env.DB.prepare(
      'INSERT INTO review_schedule (user_id, question_id, due_date, interval_days, ease, reps, lapses, last_result) ' +
        'VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(user_id, question_id) DO UPDATE SET ' +
        'due_date = excluded.due_date, interval_days = excluded.interval_days, ease = excluded.ease, ' +
        'reps = excluded.reps, lapses = excluded.lapses, last_result = excluded.last_result, updated_at = CURRENT_TIMESTAMP',
    ).bind(user.uid, qid, plan.due_date, plan.interval_days, plan.ease, plan.reps, plan.lapses, plan.last_result),
  ]);

  const insertResult = results[0]!;

  if (mode === 'sequential') {
    const scopeKey = sequentialScopeKey({ module: body.module, modules: pickModules(body.modules), type: body.type });
    await c.env.DB.prepare(
      'INSERT INTO seq_progress (user_id, scope, qid) VALUES (?, ?, ?) ON CONFLICT(user_id, scope) DO UPDATE SET qid = excluded.qid, updated_at = CURRENT_TIMESTAMP',
    )
      .bind(user.uid, scopeKey, qid)
      .run();
  }

  return c.json({
    ...gradedPayload(question, userAnswer, correct),
    ok: true,
    history_id: Number(insertResult.meta.last_row_id),
    due_date: plan.due_date,
    session,
  });
});

practice.post('/end', async (c) => {
  const user = requireUser(c);
  const body = (await c.req.json().catch(() => ({}))) as { session?: number };
  let sessionId = Number(body.session ?? 0);
  if (!Number.isFinite(sessionId) || !sessionId) {
    const open = await first<{ id: number }>(
      c.env,
      'SELECT id FROM practice_sessions WHERE user_id = ? AND ended_at IS NULL ORDER BY id DESC LIMIT 1',
      user.uid,
    );
    sessionId = Number(open?.id ?? 0);
  }
  if (!sessionId) return c.json({ ok: true, session: null });
  const answered = await first<{ n: number }>(
    c.env,
    'SELECT COUNT(*) AS n FROM history WHERE session_id = ? AND user_id = ?',
    sessionId,
    user.uid,
  );
  if ((answered?.n ?? 0) > 0) {
    await c.env.DB.prepare('UPDATE practice_sessions SET ended_at = ? WHERE id = ? AND ended_at IS NULL')
      .bind(new Date().toISOString(), sessionId)
      .run();
    return c.json({ ok: true, session: sessionId });
  }
  await c.env.DB.prepare('DELETE FROM practice_sessions WHERE id = ? AND user_id = ?').bind(sessionId, user.uid).run();
  return c.json({ ok: true, session: null });
});