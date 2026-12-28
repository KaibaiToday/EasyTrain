import { Hono } from 'hono';
import { plainRich } from '@easytrain/shared';
import { HTTPException } from 'hono/http-exception';
import type { AppEnv } from '../env';
import { all, first, run } from '../db';
import { unpack } from '../domain';
import { answerToLetters, csvToEntries, parseQuestionFile, type ParsedQuestion, type ParseResult } from '../domain/questionFile';
import { requireRole, requireUser } from '../guard';
import { generatePasswordHash } from '../passwords';
import { SCOPE_ALL } from '../scope';
import { adminInviteCodes } from './inviteCodes';
import { readBoundedJson } from '../domain/images';
import { MAX_IMPORT_BODY, prepareImportResources, resourcesForQuestion, uploadImportResources } from '../domain/importResources';

export const admin = new Hono<AppEnv>();

admin.use('*', async (c, next) => {
  await requireRole(c, ['admin', 'maintainer']);
  await next();
});

admin.route('/invite-codes', adminInviteCodes);

admin.get('/modules', async (c) => {
  const modules = await all<{ module: string }>(c.env, 'SELECT module FROM questions GROUP BY module ORDER BY module');
  return c.json({ ok: true, modules: modules.map((row) => String(row.module)) });
});

const adminUsers = new Hono<AppEnv>();

adminUsers.use('*', async (c, next) => {
  await requireRole(c, ['admin']);
  await next();
});

adminUsers.get('/', async (c) => {
  const rows = await all<Record<string, unknown>>(
    c.env,
    'SELECT u.id, u.username, u.role, u.created_at, ' +
      '(SELECT COUNT(*) FROM history h WHERE h.user_id = u.id) AS attempts FROM users u ORDER BY u.id',
  );
  // `*` = 不受限（含未来新增模块）；空数组 = 什么都看不到（默认）
  const scopes = await all<{ user_id: number; module: string }>(
    c.env,
    'SELECT user_id, module FROM user_scopes ORDER BY module',
  ).catch(() => [] as { user_id: number; module: string }[]);
  const byUser = new Map<number, string[]>();
  for (const row of scopes) {
    const list = byUser.get(Number(row.user_id)) ?? [];
    list.push(String(row.module));
    byUser.set(Number(row.user_id), list);
  }
  const modules = await all<{ module: string }>(c.env, 'SELECT module, COUNT(*) AS n FROM questions GROUP BY module ORDER BY module');
  return c.json({
    ok: true,
    items: rows.map((row) => ({ ...row, scope: byUser.get(Number(row.id)) ?? [] })),
    modules: modules.map((row) => String(row.module)),
  });
});

/** 全量替换某个用户的可见模块；传 `*` = 不受限，空数组 = 不可见（新用户默认）。 */
adminUsers.put('/:id/scope', async (c) => {
  const id = Number(c.req.param('id'));
  if (!Number.isFinite(id)) return c.json({ ok: false, error: 'bad_id' }, 400);
  const body = (await c.req.json().catch(() => ({}))) as { modules?: unknown };
  const picked = [...new Set(
    (Array.isArray(body.modules) ? body.modules : [])
      .map((value) => String(value ?? '').trim())
      .filter(Boolean),
  )].slice(0, 500);
  // `*` 一出现就是「全部」，其他勾选没有意义
  const modules = picked.includes(SCOPE_ALL) ? [SCOPE_ALL] : picked;
  const statements = [c.env.DB.prepare('DELETE FROM user_scopes WHERE user_id = ?').bind(id)];
  for (const part of chunk(modules, 40)) {
    statements.push(
      c.env.DB.prepare(
        'INSERT INTO user_scopes (user_id, module) VALUES ' + part.map(() => '(?, ?)').join(', '),
      ).bind(...part.flatMap((module) => [id, module])),
    );
  }
  await c.env.DB.batch(statements);
  return c.json({ ok: true, modules });
});

adminUsers.post('/', async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as { username?: string; password?: string; role?: string };
  const username = String(body.username ?? '').trim();
  const password = String(body.password ?? '');
  if (body.role === 'admin') return c.json({ ok: false, error: 'role_forbidden' }, 403);
  if (body.role !== undefined && body.role !== 'learner' && body.role !== 'maintainer') {
    return c.json({ ok: false, error: 'invalid_input' }, 400);
  }
  const role = body.role ?? 'learner';
  if (!username || password.length < 6) return c.json({ ok: false, error: 'invalid_input' }, 400);
  if (await first(c.env, 'SELECT id FROM users WHERE username = ?', username)) {
    return c.json({ ok: false, error: 'username_taken' }, 409);
  }
  const result = await run(
    c.env,
    'INSERT INTO users (username, password_hash, role) VALUES (?, ?, ?)',
    username,
    await generatePasswordHash(password),
    role,
  );
  return c.json({ ok: true, id: Number(result.meta.last_row_id) }, 201);
});

adminUsers.patch('/:id', async (c) => {
  const id = Number(c.req.param('id'));
  if (!Number.isFinite(id) || id <= 0) return c.json({ ok: false, error: 'bad_id' }, 400);
  const body = (await c.req.json().catch(() => ({}))) as { role?: string; password?: string };
  let nextRole: 'learner' | 'maintainer' | undefined;
  if (body.role !== undefined) {
    if (body.role === 'admin') return c.json({ ok: false, error: 'role_forbidden' }, 403);
    if (body.role !== 'learner' && body.role !== 'maintainer') {
      return c.json({ ok: false, error: 'invalid_input' }, 400);
    }
    const target = await first<{ role: string }>(c.env, 'SELECT role FROM users WHERE id = ?', id);
    if (!target) return c.json({ ok: false, error: 'not_found' }, 404);
    if (target.role === 'admin') return c.json({ ok: false, error: 'role_forbidden' }, 403);
    nextRole = body.role;
  }
  const nextPassword = typeof body.password === 'string' && body.password.length >= 6 ? body.password : undefined;
  const sets: string[] = [];
  const params: unknown[] = [];
  if (nextRole !== undefined) {
    sets.push('role = ?');
    params.push(nextRole);
  }
  if (nextPassword !== undefined) {
    sets.push('password_hash = ?');
    params.push(await generatePasswordHash(nextPassword));
  }
  if (sets.length) {
    sets.push('session_version = session_version + 1');
    await run(c.env, 'UPDATE users SET ' + sets.join(', ') + ' WHERE id = ?', ...params, id);
  }
  return c.json({ ok: true });
});

adminUsers.delete('/:id', async (c) => {
  const id = Number(c.req.param('id'));
  const me = requireUser(c);
  if (id === me.uid) return c.json({ ok: false, error: 'self_delete' }, 400);
  await c.env.DB.batch([
    c.env.DB.prepare('DELETE FROM history WHERE user_id = ?').bind(id),
    c.env.DB.prepare('DELETE FROM favorites WHERE user_id = ?').bind(id),
    c.env.DB.prepare('DELETE FROM review_schedule WHERE user_id = ?').bind(id),
    c.env.DB.prepare('DELETE FROM practice_sessions WHERE user_id = ?').bind(id),
    c.env.DB.prepare('DELETE FROM user_scopes WHERE user_id = ?').bind(id),
    c.env.DB.prepare('DELETE FROM supervisor_requests WHERE supervisor_id = ? OR learner_id = ? OR requester_id = ?').bind(id, id, id),
    c.env.DB.prepare('DELETE FROM supervisor_links WHERE supervisor_id = ? OR learner_id = ?').bind(id, id),
    c.env.DB.prepare('DELETE FROM users WHERE id = ?').bind(id),
  ]);
  return c.json({ ok: true });
});

admin.route('/users', adminUsers);

admin.get('/feedback', async (c) => {
  const status = c.req.query('status') ?? 'open';
  const where = status === 'all' ? '' : 'WHERE f.status = ? ';
  const rows = await all<Record<string, unknown>>(
    c.env,
    'SELECT f.id, f.question_id, f.reason, f.note, f.status, f.created_at, u.username, q.stem ' +
      'FROM question_feedback f JOIN users u ON u.id = f.user_id JOIN questions q ON q.id = f.question_id ' +
      where + 'ORDER BY f.id DESC LIMIT 100',
    ...(status === 'all' ? [] : [status]),
  );
  return c.json({ ok: true, items: rows });
});

admin.post('/feedback/:id/resolve', async (c) => {
  const id = Number(c.req.param('id'));
  await run(c.env, "UPDATE question_feedback SET status = 'done' WHERE id = ?", id);
  return c.json({ ok: true });
});

admin.get('/questions/:id', async (c) => {
  const id = Number(c.req.param('id'));
  const row = await first<Record<string, unknown>>(c.env, 'SELECT * FROM questions WHERE id = ?', id);
  if (!row) return c.json({ ok: false, error: 'not_found' }, 404);
  const question = unpack(row);
  return c.json({ ok: true, question });
});

/** 删除题目时一并清掉所有引用，避免历史/复习/收藏里留下孤儿行。 */
const QUESTION_LINKS = ['history', 'favorites', 'review_schedule', 'question_feedback'];

async function purgeQuestions(c: Parameters<typeof requireUser>[0], ids: number[]): Promise<number> {
  let deleted = 0;
  for (const part of chunk(ids, 40)) {
    const marks = part.map(() => '?').join(',');
    const statements = QUESTION_LINKS.map((table) =>
      c.env.DB.prepare(`DELETE FROM ${table} WHERE question_id IN (${marks})`).bind(...part),
    );
    statements.push(c.env.DB.prepare(`DELETE FROM questions WHERE id IN (${marks})`).bind(...part));
    const results = await c.env.DB.batch(statements);
    deleted += Number(results[results.length - 1]?.meta?.changes ?? 0);
  }
  return deleted;
}

admin.delete('/questions/:id', async (c) => {
  const id = Number(c.req.param('id'));
  if (!Number.isFinite(id) || id <= 0) return c.json({ ok: false, error: 'bad_id' }, 400);
  const deleted = await purgeQuestions(c, [id]);
  if (!deleted) return c.json({ ok: false, error: 'not_found' }, 404);
  return c.json({ ok: true, deleted });
});

admin.post('/questions/bulk-delete', async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as { ids?: unknown };
  const ids = [...new Set(
    (Array.isArray(body.ids) ? body.ids : [])
      .map((value) => Number(value))
      .filter((value) => Number.isFinite(value) && value > 0),
  )];
  if (!ids.length) return c.json({ ok: false, error: 'empty_ids' }, 400);
  if (ids.length > 500) return c.json({ ok: false, error: 'too_many', limit: 500 }, 400);
  const deleted = await purgeQuestions(c, ids);
  return c.json({ ok: true, requested: ids.length, deleted });
});

admin.post('/questions', async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as {
    id?: number;
    stem?: string;
    qtype?: string;
    module?: string;
    difficulty?: string;
    explanation?: string;
    options?: { description: string; explanation: string }[];
    answer?: string[];
  };
  const stem = String(body.stem ?? '').trim();
  if (!stem) return c.json({ ok: false, error: 'stem_required' }, 400);
  const qtype = String(body.qtype ?? '单选题');
  const isBlank = qtype === '填空题';
  if (isBlank && (!Array.isArray(body.answer) || body.answer.length !== 1 ||
    typeof body.answer[0] !== 'string' || !body.answer[0].trim() ||
    (body.options != null && (!Array.isArray(body.options) || body.options.length > 0)))) {
    return c.json({ ok: false, error: 'invalid_blank_answer' }, 400);
  }
  const options = isBlank ? [] : (body.options ?? [])
    .map((option, index) => ({ id: String(index + 1), description: String(option.description ?? ''), explanation: String(option.explanation ?? '') }))
    .filter((option) => option.description);
  const answer = (body.answer ?? []).map((value) => isBlank ? value.trim() : String(value));
  const payload = JSON.stringify({ options, answer });
  if (body.id) {
    await run(
      c.env,
      'UPDATE questions SET stem = ?, qtype = ?, module = ?, difficulty = ?, explanation = ?, payload = ? WHERE id = ?',
      stem,
      qtype,
      String(body.module ?? '未分组'),
      String(body.difficulty ?? '无'),
      String(body.explanation ?? ''),
      payload,
      Number(body.id),
    );
    return c.json({ ok: true, id: Number(body.id) });
  }
  const result = await run(
    c.env,
    'INSERT INTO questions (stem, qtype, module, difficulty, explanation, payload) VALUES (?, ?, ?, ?, ?, ?)',
    stem,
    qtype,
    String(body.module ?? '未分组'),
    String(body.difficulty ?? '无'),
    String(body.explanation ?? ''),
    payload,
  );
  return c.json({ ok: true, id: Number(result.meta.last_row_id) }, 201);
});

/**
 * 导出：默认输出与「题库模板.json」同构的中文格式，保证「导出 → 编辑 → 导入」闭环。
 * format=raw 保留旧的英文键 + 选项 id 形态，给程序用；format=csv 为旧版表格。
 * 加 ?id=1 才带出题号（默认不带，导入时也默认忽略题号，只做新增）。
 */
admin.get('/export', async (c) => {
  const format = c.req.query('format') ?? 'template';
  const withId = c.req.query('id') === '1';
  const rows = await all<Record<string, unknown>>(c.env, 'SELECT * FROM questions ORDER BY id');
  const questions = rows.map(unpack);

  if (format === 'raw') {
    return c.json({
      ok: true,
      items: questions.map((question) => ({
        id: question.id,
        stem: question.stem,
        qtype: question.qtype,
        module: question.module,
        difficulty: question.difficulty,
        explanation: question.explanation,
        options: question.options.map((option) => ({ description: option.description, explanation: option.explanation })),
        answer: question.answer,
      })),
    });
  }

  if (format === 'csv') {
    c.header('Content-Type', 'text/csv; charset=utf-8');
    c.header('Content-Disposition', 'attachment; filename="questions.csv"');
    return c.body('\uFEFF' + toCsv(questions, withId));
  }

  return c.json(templateFile(questions, withId));
});

type StoredQuestion = ReturnType<typeof unpack>;

const CSV_OPTION_COLUMNS = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];

function csvCell(value: unknown): string {
  const text = String(value ?? '');
  return /[",\n\r]/.test(text) ? '"' + text.replace(/"/g, '""') + '"' : text;
}

function csvLine(cells: string[]): string {
  return cells.map(csvCell).join(',');
}

/** 存储形态 → 模板条目：答案回写成字母 / 正确错误 / 填空文本。 */
function templateQuestion(question: StoredQuestion, withId: boolean): Record<string, unknown> {
  const item: Record<string, unknown> = {};
  if (withId) item['题号'] = question.id;
  item['题干'] = question.stem;
  item['题型'] = question.qtype;
  item['模块'] = question.module;
  item['难度'] = question.difficulty;
  item['总解析'] = question.explanation;
  if (question.qtype !== '填空题') {
    item['选项'] = question.options.map((option) => ({ 内容: option.description, 解析: option.explanation }));
  }
  item['答案'] = answerToLetters(question.qtype, question.options, question.answer);
  return item;
}

function templateFile(questions: StoredQuestion[], withId: boolean) {
  return {
    _说明: [
      'EasyTrain 题库文件。顶层以 _ 开头的键都是说明，导入时会忽略。',
      '把题目放进「题目」数组，然后在「导入题库」页选择文件 → 校验预览 → 确认导入。',
      '单选题/多选题必填「选项」（2-8 项，按顺序对应 A、B、C…）；判断题选项可省略（默认正确/错误）；填空题不要写选项。',
      '「答案」写字母（A / ACD）、1 起算序号（[1,3]）、选项原文，判断题写 正确/错误，填空题写完整答案。',
      '「题号」由数据库自增分配，导入时一律忽略；只有 onDuplicate=update 模式才会按题号更新。',
      '需要图片题时，把「_图片资源模板」中的 resources 和题目复制到文件顶层，再替换图片及题目；_图片资源模板 自身是说明，会被忽略，不会自动导入示例。',
      '图片上传后可通过链接公开访问，请勿放入敏感图片；校验预览只校验、不上传，确认导入时仅上传实际入库题引用的图片。',
      '图片资源无效或引用缺失会阻止整份文件导入；同一张图可用同一资源名在多道题、题干、选项和解析中复用，无需重复填写 base64。',
      '导出保留图片 URL，不会把图片重新嵌入 resources；需要离线内嵌时请自行重新提供图片资源。',
      'resources 最多 50 张、单张解码不超过 5 MiB、合计不超过 10 MiB，整个请求（含 base64）不超过 16 MiB；超限请压缩图片或拆分为多个 JSON 文件分批导入，每份都需带齐其题目引用的资源。',
    ],
    _字段: {
      题号: '选填，导入时忽略（数据库自增）；导出时带 ?id=1 才会带上。',
      题干: '必填。',
      题型: '必填：单选题 / 多选题 / 判断题 / 填空题。',
      模块: '选填，默认「未分组」。',
      难度: '选填，默认「无」；现有题库用「简单」「中等」。',
      总解析: '选填，题目级整体解析。',
      选项: '每项为 {内容, 解析}，也可直接写字符串；判断题可省略。',
      答案: '单选 A；多选 ABC 或 ["A","C"]；判断 正确/错误；填空 完整答案文本。',
      resources: {
        位置: '文件顶层对象，格式为 {资源名:{type,data}}，不要放进单道题目；无图片时保留 {}。资源名限 A-Z、a-z、0-9、_、.、-，长度 1-100。',
        type: '图片 MIME：image/png、image/jpeg、image/webp、image/gif 或 image/avif，必须与实际图片格式一致。',
        data: '实际图片文件的纯 base64 字符串，不含 data:image/...;base64, 前缀。',
        reference: '在题干、选项或解析中写 [!image:resource:figure1|示意图]；figure1 对应顶层 resources 的资源名，第三段缩略图也可写 resource:figure1。',
      },
    },
    _空白模板: {
      题干: '',
      题型: '单选题',
      模块: '',
      难度: '',
      总解析: '',
      选项: [
        { 内容: '', 解析: '' },
        { 内容: '', 解析: '' },
      ],
      答案: '',
    },
    _图片资源模板: {
      resources: {
        figure1: {
          type: 'image/png',
          data: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aC5kAAAAASUVORK5CYII=',
        },
      },
      题目: [{
        题型: '判断题',
        题干: '【示例，复制到顶层后使用】同一张图片可以在多道题中复用。[!image:resource:figure1|示意图]',
        答案: '正确',
        总解析: '同一资源名可重复引用；请将此 1×1 PNG 替换为实际题目图片，并修改题干和答案。',
      }],
    },
    resources: {},
    题目: questions.map((question) => templateQuestion(question, withId)),
  };
}

function toCsv(questions: StoredQuestion[], withId: boolean): string {
  const header = [...(withId ? ['题号'] : []), '题干', '题型', '模块', '难度', '答案', ...CSV_OPTION_COLUMNS, '总解析'];
  const lines = [csvLine(header)];
  for (const question of questions) {
    const letters = answerToLetters(question.qtype, question.options, question.answer);
    const options = CSV_OPTION_COLUMNS.map((_, index) => question.options[index]?.description ?? '');
    const cells = [question.stem, question.qtype, question.module, question.difficulty, letters, ...options, question.explanation];
    lines.push(csvLine(withId ? [String(question.id), ...cells] : cells));
  }
  return lines.join('\n') + '\n';
}

/** CSV 模板：表头与示例行都按同一套列生成，不会再出现错位。 */
const TEMPLATE_CSV =
  [
    csvLine(['题干', '题型', '模块', '难度', '答案', ...CSV_OPTION_COLUMNS, '总解析']),
    csvLine([
      '【示例，导入前请删除】物质的量是表示含有一定数目粒子的集合体。',
      '单选题',
      '未分组',
      '简单',
      'A',
      '物质的量是表示含有一定数目粒子的集合体',
      '物质的量就是物质的质量',
      '物质的量的单位是克',
      '1 mol 任何物质都含有 6.02×10²³ 个原子',
      '',
      '',
      '',
      '',
      '物质的量衡量粒子数目，单位是摩尔。',
    ]),
  ].join('\n') + '\n';

admin.get('/template', (c) => {
  const format = c.req.query('format') ?? 'json';
  if (format === 'csv') {
    c.header('Content-Type', 'text/csv; charset=utf-8');
    c.header('Content-Disposition', 'attachment; filename="questions-template.csv"');
    return c.body('\uFEFF' + TEMPLATE_CSV);
  }
  return c.json(templateFile([], false));
});

function chunk<T>(items: T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let index = 0; index < items.length; index += size) chunks.push(items.slice(index, index + size));
  return chunks;
}

function payloadOf(item: ParsedQuestion): string {
  return JSON.stringify({
    options: item.options.map((option, index) => ({
      id: String(index + 1),
      description: option.description,
      explanation: option.explanation,
    })),
    answer: item.answer,
  });
}

/** 每批语句数：D1 batch 一次往返，151 题 4 批足够，别把单批撑到几 MB。 */
const IMPORT_BATCH = 40;

/**
 * 批量导入。文件层的中文格式 / 字母答案在这里一次性归一，写库时选项 id 由位置生成，
 * 题号交给 D1 自增，绝不自行编序号。
 *
 * onDuplicate：
 * - add（默认）：只新增，重复导入就是两份（与模板「导入只做新增」一致）
 * - skip：题干完全相同则跳过
 * - update：按文件里的「题号」更新，题号不存在则新增
 */
admin.post('/import', async (c) => {
  let rawBody: unknown;
  try {
    rawBody = await readBoundedJson(c.req.raw, MAX_IMPORT_BODY, 'import_too_large');
  } catch (error) {
    if (error instanceof HTTPException && error.status === 413) return c.json({ ok: false, error: 'import_too_large' }, 413);
    throw error;
  }
  const body = (rawBody && typeof rawBody === 'object' && !Array.isArray(rawBody) ? rawBody : {}) as {
    file?: unknown;
    entries?: unknown;
    csv?: string;
    dryRun?: boolean;
    onDuplicate?: string;
  };
  const mode = body.onDuplicate === 'skip' || body.onDuplicate === 'update' ? body.onDuplicate : 'add';
  const source = body.file ?? body.entries;

  let input = source;
  let csvError: string | undefined;
  if (typeof body.csv === 'string' && body.csv.trim() && source === undefined) {
    const converted = csvToEntries(body.csv);
    input = converted.entries;
    csvError = converted.error;
  } else if (source === undefined) {
    return c.json({ ok: false, error: 'empty_file' }, 400);
  }
  const prepared = await prepareImportResources(input, c.req.url, Boolean(c.env.MEDIA_BUCKET));
  const parsed: ParseResult = csvError
    ? { items: [], issues: [{ index: 0, field: '文件', message: csvError, fatal: true }], received: 0 }
    : parseQuestionFile(prepared.source);
  const invalidEntries = new Set(parsed.issues.filter((issue) => issue.fatal).map((issue) => issue.index));
  const validEntryRefs = prepared.refsByEntry.filter((_, index) => !invalidEntries.has(index + 1));
  const refsByItem = parsed.items.map((item, index) => resourcesForQuestion(item, validEntryRefs[index] ?? new Set(), prepared));
  const referenced = new Set(refsByItem.flatMap((refs) => [...refs]));
  const resources = { total: prepared.total, referenced: referenced.size, uploaded: 0 };
  if (prepared.issues.length) {
    const failure = {
      received: parsed.received, valid: 0, invalid: Math.max(1, parsed.received),
      blocking: true, created: 0, updated: 0, skipped: 0,
      issues: prepared.issues, preview: [], resources,
    };
    return body.dryRun
      ? c.json({ ok: true, dry_run: true, ...failure })
      : c.json({ ok: false, error: 'invalid_resources', ...failure }, 400);
  }

  const invalid = parsed.issues.filter((issue) => issue.fatal).length;
  const preview = parsed.items.slice(0, 5).map((item) => ({
    stem: (() => {
      const plain = plainRich(item.stem);
      return plain.length > 42 ? plain.slice(0, 42) + '…' : plain;
    })(),
    qtype: item.qtype,
    module: item.module,
    difficulty: item.difficulty,
    options: item.options.length,
    answer: answerToLetters(
      item.qtype,
      item.options.map((option, index) => ({ id: String(index + 1), description: option.description })),
      item.answer,
    ),
  }));

  if (body.dryRun) {
    return c.json({
      ok: true,
      dry_run: true,
      received: parsed.received,
      valid: parsed.items.length,
      invalid,
      created: 0,
      updated: 0,
      skipped: 0,
      issues: parsed.issues,
      preview,
      resources,
    });
  }

  if (!parsed.items.length) {
    return c.json({ ok: false, error: 'no_valid_question', received: parsed.received, issues: parsed.issues, resources }, 400);
  }

  // 查重与查存在只做必要的分片查询（整批一次，不是每条一次）
  const existingByStem = new Map<string, number>();
  const existingIds = new Set<number>();
  if (mode !== 'add') {
    for (const part of chunk(parsed.items.map((item) => item.stem), 40)) {
      const rows = await all<{ id: number; stem: string }>(
        c.env,
        'SELECT id, stem FROM questions WHERE stem IN (' + part.map(() => '?').join(',') + ')',
        ...part,
      );
      for (const row of rows) existingByStem.set(String(row.stem), Number(row.id));
    }
  }
  if (mode === 'update') {
    const ids = parsed.items.map((item) => item.refId).filter((id) => id > 0);
    for (const part of chunk(ids, 40)) {
      const rows = await all<{ id: number }>(
        c.env,
        'SELECT id FROM questions WHERE id IN (' + part.map(() => '?').join(',') + ')',
        ...part,
      );
      for (const row of rows) existingIds.add(Number(row.id));
    }
  }

  const statements: D1PreparedStatement[] = [];
  const plannedStems = new Set<string>();
  const updateSql =
    'UPDATE questions SET stem = ?, qtype = ?, module = ?, difficulty = ?, explanation = ?, payload = ? WHERE id = ?';
  const insertSql =
    'INSERT INTO questions (stem, qtype, module, difficulty, explanation, payload) VALUES (?, ?, ?, ?, ?, ?)';
  let created = 0;
  let updated = 0;
  let skipped = 0;

  const toUpload = new Set<string>();
  for (const [itemIndex, item] of parsed.items.entries()) {
    const updateTarget = mode === 'update' && item.refId > 0 && existingIds.has(item.refId) ? item.refId : 0;
    if (updateTarget) {
      for (const id of refsByItem[itemIndex] ?? []) toUpload.add(id);
      statements.push(
        c.env.DB.prepare(updateSql).bind(
          item.stem,
          item.qtype,
          item.module,
          item.difficulty,
          item.explanation,
          payloadOf(item),
          updateTarget,
        ),
      );
      updated += 1;
      continue;
    }
    // skip 模式：题库里已有相同题干，或本批次前面已经排过同一题干，都跳过
    if (mode === 'skip' && (existingByStem.has(item.stem) || plannedStems.has(item.stem))) {
      skipped += 1;
      continue;
    }
    plannedStems.add(item.stem);
    for (const id of refsByItem[itemIndex] ?? []) toUpload.add(id);
    statements.push(
      c.env.DB.prepare(insertSql).bind(
        item.stem,
        item.qtype,
        item.module,
        item.difficulty,
        item.explanation,
        payloadOf(item),
      ),
    );
    created += 1;
  }

  resources.referenced = toUpload.size;
  try {
    resources.uploaded = await uploadImportResources(c.env.MEDIA_BUCKET, prepared, toUpload, (count) => { resources.uploaded = count; });
  } catch {
    return c.json({ ok: false, error: 'resource_upload_failed', resources }, 502);
  }

  for (const part of chunk(statements, IMPORT_BATCH)) {
    await c.env.DB.batch(part);
  }

  return c.json({
    ok: true,
    dry_run: false,
    mode,
    received: parsed.received,
    valid: parsed.items.length,
    invalid,
    created,
    updated,
    skipped,
    issues: parsed.issues,
    preview,
    resources,
  });
});