import { Hono } from 'hono';
import type { AppEnv } from '../env';
import { all, first } from '../db';
import { requireUser } from '../guard';
import { unpack } from '../domain';

export const history = new Hono<AppEnv>();

const PAGE_SIZE = 10;

history.get('/', async (c) => {
  const user = requireUser(c);
  const page = Math.max(1, Number(c.req.query('page') ?? 1));
  const total = await first<{ n: number }>(
    c.env,
    'SELECT COUNT(*) AS n FROM practice_sessions WHERE user_id = ? AND ended_at IS NOT NULL',
    user.uid,
  );
  const rows = await all<Record<string, unknown>>(
    c.env,
    'SELECT s.id, s.mode, s.started_at, s.ended_at, ' +
      'COUNT(h.id) AS answered, COALESCE(SUM(h.correct), 0) AS correct, ' +
      'COALESCE(SUM(h.elapsed), 0) AS elapsed, ' +
      'GROUP_CONCAT(DISTINCT q.module) AS modules ' +
      'FROM practice_sessions s ' +
      'LEFT JOIN history h ON h.session_id = s.id ' +
      'LEFT JOIN questions q ON q.id = h.question_id ' +
      'WHERE s.user_id = ? AND s.ended_at IS NOT NULL GROUP BY s.id ORDER BY s.id DESC LIMIT ? OFFSET ?',
    user.uid,
    PAGE_SIZE,
    (page - 1) * PAGE_SIZE,
  );
  return c.json({
    ok: true,
    page,
    per_page: PAGE_SIZE,
    pages: Math.max(1, Math.ceil((total?.n ?? 0) / PAGE_SIZE)),
    total: total?.n ?? 0,
    items: rows.map((row) => {
      const answered = Number(row.answered);
      const correct = Number(row.correct);
      const seconds = Math.round(Number(row.elapsed) / 1000);
      return {
        id: Number(row.id),
        mode: String(row.mode),
        started_at: String(row.started_at),
        ended_at: row.ended_at === null ? null : String(row.ended_at),
        answered,
        correct,
        accuracy: answered ? Math.round((correct / answered) * 100) : 0,
        seconds,
        average: answered ? Math.round(seconds / answered) : 0,
        modules: row.modules ? String(row.modules) : '',
      };
    }),
  });
});

history.get('/answers', async (c) => {
  const user = requireUser(c);
  const page = Math.max(1, Number(c.req.query('page') ?? 1));
  const total = await first<{ n: number }>(c.env, 'SELECT COUNT(*) AS n FROM history WHERE user_id = ?', user.uid);
  const rows = await all<Record<string, unknown>>(
    c.env,
    'SELECT h.id, h.question_id, h.user_answer, h.correct, h.timestamp, q.stem, q.qtype ' +
      'FROM history h LEFT JOIN questions q ON q.id = h.question_id WHERE h.user_id = ? ' +
      'ORDER BY h.id DESC LIMIT ? OFFSET ?',
    user.uid,
    20,
    (page - 1) * 20,
  );
  return c.json({
    ok: true,
    page,
    pages: Math.max(1, Math.ceil((total?.n ?? 0) / 20)),
    total: total?.n ?? 0,
    items: rows.map((row) => ({
      id: Number(row.id),
      qid: Number(row.question_id),
      stem: row.stem ? String(row.stem) : '',
      qtype: row.qtype ? String(row.qtype) : '',
      user_answer: String(row.user_answer),
      correct: Number(row.correct),
      timestamp: String(row.timestamp),
    })),
  });
});

history.get('/:id', async (c) => {
  const user = requireUser(c);
  const id = Number(c.req.param('id'));
  const session = await first<Record<string, unknown>>(
    c.env,
    'SELECT * FROM practice_sessions WHERE id = ? AND user_id = ?',
    id,
    user.uid,
  );
  if (!session) return c.json({ ok: false, error: 'not_found' }, 404);
  const rows = await all<Record<string, unknown>>(
    c.env,
    'SELECT h.id, h.question_id, h.user_answer, h.correct, h.elapsed, h.timestamp, q.stem, q.qtype, q.payload ' +
      'FROM history h JOIN questions q ON q.id = h.question_id WHERE h.session_id = ? ORDER BY h.id',
    id,
  );
  const items = rows.map((row) => {
    const payload = JSON.parse(String(row.payload ?? '{}')) as { options?: { id: string }[]; answer?: string[] };
    const options = (payload.options ?? []).map((option, index) => ({
      id: String(option.id),
      letter: String.fromCharCode(65 + index),
    }));
    const letters = (values: string[]) =>
      values
        .map((value) => options.find((option) => option.id === value)?.letter ?? value)
        .sort()
        .join('');
    return {
      id: Number(row.id),
      qid: Number(row.question_id),
      stem: String(row.stem),
      qtype: String(row.qtype),
      user_answer: String(row.user_answer),
      correct_answer: row.qtype === '填空题' ? unpack(row).answer[0] ?? '' : letters((payload.answer ?? []).map(String)),
      correct: Number(row.correct),
      elapsed: Number(row.elapsed),
      timestamp: String(row.timestamp),
    };
  });
  const answered = items.length;
  const correctCount = items.filter((item) => item.correct).length;
  const seconds = items.reduce((sum, item) => sum + item.elapsed, 0) / 1000;
  return c.json({
    ok: true,
    session: {
      id: Number(session.id),
      mode: String(session.mode),
      started_at: String(session.started_at),
      ended_at: session.ended_at === null ? null : String(session.ended_at),
    },
    stats: {
      answered,
      accuracy: answered ? Math.round((correctCount / answered) * 100) : 0,
      seconds: Math.round(seconds),
      average: answered ? Math.round(seconds / answered) : 0,
    },
    items,
  });
});
