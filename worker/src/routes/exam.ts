import { Hono } from 'hono';
import type { AppEnv } from '../env';
import { all, first, run } from '../db';
import { grade, unpack } from '../domain';
import { requireUser } from '../guard';
import { moduleScope, scopeClause } from '../scope';

export const exam = new Hono<AppEnv>();

type SessionRow = {
  id: number;
  mode: string;
  question_ids: string;
  start_time: string;
  duration: number;
  completed: number;
  score: number | null;
};

async function questionsByIds(c: Parameters<typeof requireUser>[0], ids: number[]) {
  if (!ids.length) return [];
  const marks = ids.map(() => '?').join(',');
  const rows = await all<Record<string, unknown>>(
    c.env,
    'SELECT id, stem, qtype, module, difficulty, explanation, payload FROM questions WHERE id IN (' + marks + ')',
    ...ids,
  );
  const byId = new Map(rows.map((row) => [Number(row.id), unpack(row)]));
  return ids.map((id) => byId.get(id)).filter((row): row is NonNullable<typeof row> => Boolean(row));
}

function item(question: ReturnType<typeof unpack>, index: number) {
  return {
    qid: question.id,
    index: index + 1,
    stem: question.stem,
    qtype: question.qtype,
    module: question.module,
    options: question.options.map((option, position) => ({
      id: option.id,
      letter: String.fromCharCode(65 + position),
      description: option.description,
    })),
  };
}

function resultDetails(question: ReturnType<typeof unpack>) {
  return {
    answer_letters: question.qtype === '填空题' ? '' : question.answer
      .map((id) => question.options.findIndex((option) => option.id === id))
      .filter((position) => position >= 0)
      .map((position) => String.fromCharCode(65 + position))
      .join(''),
    ...(question.qtype === '填空题' ? { answer_text: question.answer[0] ?? '' } : {}),
    explanation: question.explanation,
    option_explanations: Object.fromEntries(question.options.map((option) => [option.id, option.explanation])),
  };
}

exam.post('/start', async (c) => {
  const user = requireUser(c);
  const open = await first<SessionRow>(
    c.env,
    'SELECT * FROM exam_sessions WHERE user_id = ? AND completed = 0 ORDER BY id DESC LIMIT 1',
    user.uid,
  );
  if (open) return c.json({ ok: true, id: open.id, resumed: true });

  const body = (await c.req.json().catch(() => ({}))) as {
    mode?: string;
    count?: number;
    module?: string;
    type?: string;
  };
  const mode = body.mode === 'timed' ? 'timed' : 'exam';
  const count = Math.min(50, Math.max(1, Number(body.count ?? 20)));
  const clauses: string[] = [];
  const params: unknown[] = [];
  // 组卷只从该用户可见的模块里抽
  const scope = scopeClause(await moduleScope(c.env, user.uid));
  if (scope.sql) {
    clauses.push(scope.sql.replace(/^ AND /, ''));
    params.push(...scope.params);
  }
  if (body.module) {
    clauses.push('module = ?');
    params.push(String(body.module));
  }
  if (body.type) {
    clauses.push('qtype = ?');
    params.push(String(body.type));
  }
  const rows = await all<{ id: number }>(
    c.env,
    'SELECT id FROM questions' + (clauses.length ? ' WHERE ' + clauses.join(' AND ') : '') + ' ORDER BY RANDOM() LIMIT ?',
    ...params,
    count,
  );
  const ids = rows.map((row) => row.id);
  const duration = mode === 'timed' ? 20 * 60 : 0;
  const result = await run(
    c.env,
    'INSERT INTO exam_sessions (user_id, mode, question_ids, start_time, duration) VALUES (?, ?, ?, ?, ?)',
    user.uid,
    mode,
    JSON.stringify(ids),
    new Date().toISOString(),
    duration,
  );
  return c.json({ ok: true, id: Number(result.meta.last_row_id), resumed: false });
});

exam.get('/current', async (c) => {
  const user = requireUser(c);
  const session = await first<SessionRow>(
    c.env,
    'SELECT * FROM exam_sessions WHERE user_id = ? AND completed = 0 ORDER BY id DESC LIMIT 1',
    user.uid,
  );
  if (!session) return c.json({ ok: true, session: null, items: [] });
  const ids = JSON.parse(session.question_ids) as number[];
  const questions = await questionsByIds(c, ids);
  const endsAt = session.duration
    ? new Date(new Date(session.start_time).getTime() + session.duration * 1000).toISOString()
    : null;
  return c.json({
    ok: true,
    session: {
      id: session.id,
      mode: session.mode,
      start_time: session.start_time,
      duration: session.duration,
      ends_at: endsAt,
      count: ids.length,
    },
    items: questions.map((question, index) => item(question, index)),
  });
});

exam.get('/:id', async (c) => {
  const user = requireUser(c);
  const id = Number(c.req.param('id'));
  const session = await first<SessionRow>(
    c.env,
    'SELECT * FROM exam_sessions WHERE id = ? AND user_id = ?',
    id,
    user.uid,
  );
  if (!session) return c.json({ ok: false, error: 'not_found' }, 404);
  const ids = JSON.parse(session.question_ids) as number[];
  const questions = await questionsByIds(c, ids);
  const historyRows = await all<Record<string, unknown>>(
    c.env,
    "SELECT question_id, user_answer, correct FROM history WHERE user_id = ? AND client_id LIKE ?",
    user.uid,
    'exam-' + id + '-%',
  );
  const byQid = new Map(historyRows.map((row) => [Number(row.question_id), row]));
  return c.json({
    ok: true,
    session: {
      id: session.id,
      mode: session.mode,
      start_time: session.start_time,
      duration: session.duration,
      completed: session.completed,
      score: session.score,
      count: ids.length,
    },
    items: questions.map((question, index) => {
      if (!session.completed) return item(question, index);
      const saved = byQid.get(question.id);
      return {
        ...item(question, index),
        user_answer: saved ? String(saved.user_answer) : '',
        correct: saved ? Number(saved.correct) : 0,
        ...resultDetails(question),
      };
    }),
  });
});

exam.post('/:id/submit', async (c) => {
  const user = requireUser(c);
  const id = Number(c.req.param('id'));
  const session = await first<SessionRow>(
    c.env,
    'SELECT * FROM exam_sessions WHERE id = ? AND user_id = ?',
    id,
    user.uid,
  );
  if (!session) return c.json({ ok: false, error: 'not_found' }, 404);
  if (session.completed) return c.json({ ok: false, error: 'already_submitted' }, 409);
  const body = (await c.req.json().catch(() => ({}))) as { answers?: Record<string, string[]> };
  const answers = body.answers ?? {};
  const ids = JSON.parse(session.question_ids) as number[];
  const questions = await questionsByIds(c, ids);
  let correct = 0;
  const items = questions.map((question, index) => {
    const values = (answers[String(question.id)] ?? []).map(String);
    const graded = grade(question, values);
    if (graded.correct) correct += 1;
    return {
      ...item(question, index),
      user_answer: graded.userAnswer,
      correct: graded.correct,
      ...resultDetails(question),
    };
  });
  const score = questions.length ? Math.round((correct / questions.length) * 100) : 0;
  await c.env.DB.batch([
    c.env.DB.prepare('UPDATE exam_sessions SET completed = 1, score = ? WHERE id = ?').bind(score, id),
    ...questions.map((question) => {
      const values = (answers[String(question.id)] ?? []).map(String);
      const graded = grade(question, values);
      return c.env.DB.prepare(
        'INSERT INTO history (user_id, question_id, user_answer, correct, client_id) VALUES (?, ?, ?, ?, ?)',
      ).bind(user.uid, question.id, graded.userAnswer, graded.correct, 'exam-' + id + '-' + question.id);
    }),
  ]);
  return c.json({ ok: true, score, correct, total: questions.length, items });
});