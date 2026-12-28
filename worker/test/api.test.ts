import { env, SELF } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import { COOKIE_NAME, secretOf, signSession } from '../src/session';

const BASE = 'http://example.com';
const DB = (env as unknown as { DB: D1Database }).DB;

function post(path: string, body: unknown, cookie?: string): Promise<Response> {
  return SELF.fetch(BASE + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) },
    body: JSON.stringify(body),
  });
}

function get(path: string, cookie?: string): Promise<Response> {
  return SELF.fetch(BASE + path, { headers: cookie ? { Cookie: cookie } : {} });
}

function put(path: string, body: unknown, cookie?: string): Promise<Response> {
  return SELF.fetch(BASE + path, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) },
    body: JSON.stringify(body),
  });
}

function patch(path: string, body: unknown, cookie?: string): Promise<Response> {
  return SELF.fetch(BASE + path, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) },
    body: JSON.stringify(body),
  });
}

function del(path: string, cookie?: string): Promise<Response> {
  return SELF.fetch(BASE + path, { method: 'DELETE', headers: cookie ? { Cookie: cookie } : {} });
}

/** 直接造一个用户并签好会话 Cookie（避免依赖注册顺序决定角色）。 */
async function makeUser(
  username: string,
  role: 'admin' | 'maintainer' | 'learner',
): Promise<{ id: number; cookie: string }> {
  const inserted = await DB.prepare('INSERT INTO users (username, password_hash, role) VALUES (?, ?, ?)')
    .bind(username, 'test-hash', role)
    .run();
  const id = Number(inserted.meta.last_row_id);
  const token = await signSession(
    { uid: id, role, exp: Math.floor(Date.now() / 1000) + 3600 },
    secretOf(env as unknown as { SECRET_KEY?: string }),
  );
  return { id, cookie: COOKIE_NAME + '=' + token };
}

async function seedModuleQuestion(stem: string, module: string): Promise<number> {
  const payload = JSON.stringify({
    options: [
      { id: '1', description: '正确项', explanation: '' },
      { id: '2', description: '错误项', explanation: '' },
    ],
    answer: ['1'],
  });
  const result = await DB.prepare(
    'INSERT INTO questions (stem, qtype, module, difficulty, explanation, payload) VALUES (?, ?, ?, ?, ?, ?)',
  )
    .bind(stem, '单选题', module, '简单', '', payload)
    .run();
  return Number(result.meta.last_row_id);
}

function stamp(): string {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
}

async function register(username: string): Promise<string> {
  const response = await post('/api/auth/register', { username, password: 'practice123' });
  expect(response.status).toBe(201);
  const cookie = response.headers.get('set-cookie') ?? '';
  expect(cookie).toContain('et_session=');
  // 新用户默认不可见题库；这里模拟管理员把整库授权给它
  const user = await DB.prepare('SELECT id FROM users WHERE username = ?').bind(username).first<{ id: number }>();
  if (user) await DB.prepare('INSERT INTO user_scopes (user_id, module) VALUES (?, ?)').bind(user.id, '*').run();
  return cookie.split(';')[0] as string;
}

async function seedQuestion(): Promise<number> {
  const payload = JSON.stringify({
    options: [
      { id: '1', description: '正确项', explanation: '因为对' },
      { id: '2', description: '错误项', explanation: '因为错' },
    ],
    answer: ['1'],
  });
  const result = await DB.prepare(
    'INSERT INTO questions (stem, qtype, module, difficulty, explanation, payload) VALUES (?, ?, ?, ?, ?, ?)',
  )
    .bind('集成测试题', '单选题', '测试模块', '简单', '总解析', payload)
    .run();
  return Number(result.meta.last_row_id);
}

describe('健康检查', () => {
  it('返回版本与时间', async () => {
    const response = await get('/api/health');
    expect(response.status).toBe(200);
    const data = (await response.json()) as { ok: boolean; version: string };
    expect(data.ok).toBe(true);
    expect(data.version).toBe('test');
  });
});

describe('认证', () => {
  it('注册后写入会话，me 能读回用户', async () => {
    const cookie = await register('alice');
    const response = await get('/api/auth/me', cookie);
    const data = (await response.json()) as { user: { username: string; role: string } | null };
    expect(data.user?.username).toBe('alice');
    expect(['admin', 'learner']).toContain(data.user?.role ?? '');
  });

  it('错误密码返回 401', async () => {
    const response = await post('/api/auth/login', { username: 'alice', password: 'wrong-password' });
    expect(response.status).toBe(401);
  });

  it('未登录访问业务接口返回 401', async () => {
    expect((await get('/api/questions')).status).toBe(401);
    expect((await get('/api/dashboard')).status).toBe(401);
  });
});

describe('判题', () => {
  it('答对写入 history，并用 client_id 幂等', async () => {
    const cookie = await register('bob');
    const qid = await seedQuestion();
    const body = { qid, answer: ['1'], mode: 'single', client_id: 'client-aaaa', elapsed_ms: 1200 };
    const first = await post('/api/practice/answer', body, cookie);
    expect(first.status).toBe(200);
    const graded = (await first.json()) as { correct: number; history_id: number };
    expect(graded.correct).toBe(1);

    const again = await post('/api/practice/answer', body, cookie);
    const duplicate = (await again.json()) as { duplicate: boolean; history_id: number };
    expect(duplicate.duplicate).toBe(true);
    expect(duplicate.history_id).toBe(graded.history_id);

    const count = await DB.prepare('SELECT COUNT(*) AS n FROM history WHERE question_id = ?')
      .bind(qid)
      .first<{ n: number }>();
    expect(count?.n).toBe(1);
  });

  it('换 client_id 在 15 秒内也不会写第二条', async () => {
    const cookie = await register('carol');
    const qid = await seedQuestion();
    await post('/api/practice/answer', { qid, answer: ['1'], mode: 'single', client_id: 'tab-a-1111' }, cookie);
    const second = await post('/api/practice/answer', { qid, answer: ['2'], mode: 'single', client_id: 'tab-b-2222' }, cookie);
    const data = (await second.json()) as { duplicate?: boolean; user_answer: string };
    expect(data.duplicate).toBe(true);
    expect(data.user_answer).toBe('1');
    const count = await DB.prepare('SELECT COUNT(*) AS n FROM history WHERE question_id = ?')
      .bind(qid)
      .first<{ n: number }>();
    expect(count?.n).toBe(1);
  });
});

describe('填空题', () => {
  it('手工录入与导入采用相同存储格式，可练习、交卷和回看', async () => {
    const admin = await makeUser('blank-admin-' + stamp(), 'admin');
    const learner = await makeUser('blank-learner-' + stamp(), 'learner');
    const module = '填空测试-' + stamp();
    await DB.prepare('INSERT INTO user_scopes (user_id, module) VALUES (?, ?)').bind(learner.id, module).run();

    const question = { stem: '填写完整坐标', qtype: '填空题', module, options: [], answer: [' 2,1 '] };
    const invalid = await post('/api/admin/questions', { ...question, answer: ['   '] }, admin.cookie);
    expect(invalid.status).toBe(400);
    const legacy = await post('/api/admin/questions', {
      ...question, options: [{ description: '2,1' }], answer: ['1'],
    }, admin.cookie);
    expect(legacy.status).toBe(400);
    const saved = await post('/api/admin/questions', question, admin.cookie);
    expect(saved.status).toBe(201);
    const { id: qid } = await saved.json<{ id: number }>();

    const imported = await post('/api/admin/import', {
      file: [{ 题干: '导入另一道填空题', 题型: '填空题', 模块: module, 答案: '2,1' }],
    }, admin.cookie);
    expect(imported.status).toBe(200);
    const rows = await DB.prepare('SELECT id, payload FROM questions WHERE module = ? ORDER BY id').bind(module)
      .all<{ id: number; payload: string }>();
    expect(rows.results.map((row) => JSON.parse(row.payload))).toEqual([
      { options: [], answer: ['2,1'] }, { options: [], answer: ['2,1'] },
    ]);
    const importedId = rows.results[1]!.id;

    const practice = await post('/api/practice/answer', { qid, answer: [' 2,1 '], client_id: 'blank-practice' }, learner.cookie);
    expect(practice.status).toBe(200);
    expect(await practice.json()).toMatchObject({ correct: 1, user_answer: '2,1', answer_ids: ['2,1'] });

    const start = await post('/api/exam/start', { module, type: '填空题', count: 2 }, learner.cookie);
    expect(start.status).toBe(200);
    const { id } = await start.json<{ id: number }>();
    for (const path of ['/api/exam/current', '/api/exam/' + id]) {
      const response = await get(path, learner.cookie);
      const data = await response.json<{ items: Record<string, unknown>[] }>();
      expect(data.items).toHaveLength(2);
      for (const item of data.items) {
        expect(item).toMatchObject({ qtype: '填空题', options: [] });
        expect(item).not.toHaveProperty('answer_text');
        expect(item).not.toHaveProperty('answer_letters');
      }
    }

    const submit = await post('/api/exam/' + id + '/submit', {
      answers: { [importedId]: ['2,1'], [qid]: ['1,2'] },
    }, learner.cookie);
    expect(submit.status).toBe(200);
    const expected = expect.arrayContaining([
      expect.objectContaining({ qid, correct: 0, user_answer: '1,2', answer_text: '2,1' }),
      expect.objectContaining({ qid: importedId, correct: 1, user_answer: '2,1', answer_text: '2,1' }),
    ]);
    expect(await submit.json()).toMatchObject({ score: 50, correct: 1, total: 2, items: expected });
    const finished = await get('/api/exam/' + id, learner.cookie);
    expect(await finished.json()).toMatchObject({ session: { completed: 1, score: 50 }, items: expected });
  });
});

describe('考试', () => {
  it('开考、取卷、交卷', async () => {
    const cookie = await register('dave');
    await seedQuestion();
    const start = await post('/api/exam/start', {}, cookie);
    expect(start.status).toBe(200);
    const current = await get('/api/exam/current', cookie);
    const data = (await current.json()) as { session: { id: number } | null; items: { qid: number }[] };
    expect(data.session).not.toBeNull();
    const submit = await post('/api/exam/' + data.session?.id + '/submit', { answers: {} }, cookie);
    const result = (await submit.json()) as { score: number; total: number };
    expect(result.total).toBeGreaterThan(0);
    expect(result.score).toBe(0);
  });
});

describe('题库导入', () => {
  it('模板格式可预览、可导入，字母答案落成选项 id 并能判对', async () => {
    const cookie = await register('importer');
    const me = await DB.prepare('SELECT id FROM users WHERE username = ?').bind('importer').first<{ id: number }>();
    await DB.prepare("UPDATE users SET role = 'admin' WHERE id = ?").bind(me?.id).run();

    const file = {
      题目: [
        {
          题干: '导入单选',
          题型: '单选题',
          模块: '导入模块',
          难度: '简单',
          总解析: '总解析文本',
          选项: [
            { 内容: '甲', 解析: '因为甲' },
            { 内容: '乙', 解析: '因为乙' },
            { 内容: '丙', 解析: '因为丙' },
            { 内容: '丁', 解析: '因为丁' },
          ],
          答案: 'C',
        },
        {
          题干: '导入多选',
          题型: '多选题',
          模块: '导入模块',
          难度: '中等',
          选项: [{ 内容: '甲' }, { 内容: '乙' }, { 内容: '丙' }, { 内容: '丁' }],
          答案: 'ABD',
        },
      ],
    };

    const dry = await post('/api/admin/import', { file, dryRun: true }, cookie);
    expect(dry.status).toBe(200);
    const preview = (await dry.json()) as { valid: number; created: number; preview: { answer: string }[] };
    expect(preview.valid).toBe(2);
    expect(preview.created).toBe(0);
    expect(preview.preview.map((item) => item.answer)).toEqual(['C', 'ABD']);

    const real = await post('/api/admin/import', { file }, cookie);
    const result = (await real.json()) as { created: number; updated: number };
    expect(result.created).toBe(2);
    expect(result.updated).toBe(0);

    const row = await DB.prepare('SELECT id, payload FROM questions WHERE stem = ?')
      .bind('导入单选')
      .first<{ id: number; payload: string }>();
    const payload = JSON.parse(row?.payload ?? '{}') as { options: { id: string }[]; answer: string[] };
    expect(payload.options.map((option) => option.id)).toEqual(['1', '2', '3', '4']);
    expect(payload.answer).toEqual(['3']);

    const answer = await post(
      '/api/practice/answer',
      { qid: row?.id, answer: ['3'], mode: 'single', client_id: 'import-check-1' },
      cookie,
    );
    const graded = (await answer.json()) as { correct: number };
    expect(graded.correct).toBe(1);

    const again = await post('/api/admin/import', { file, onDuplicate: 'skip' }, cookie);
    const skipped = (await again.json()) as { created: number; skipped: number };
    expect(skipped.created).toBe(0);
    expect(skipped.skipped).toBe(2);
  });

  it('导出默认输出模板格式，答案回写为字母', async () => {
    const cookie = await register('exporter');
    const me = await DB.prepare('SELECT id FROM users WHERE username = ?').bind('exporter').first<{ id: number }>();
    await DB.prepare("UPDATE users SET role = 'admin' WHERE id = ?").bind(me?.id).run();
    const qid = await seedQuestion();

    const response = await get('/api/admin/export', cookie);
    const data = (await response.json()) as { 题目: Record<string, unknown>[] };
    expect(Array.isArray(data.题目)).toBe(true);
    const item = data.题目.find((entry) => entry['题干'] === '集成测试题');
    expect(item?.['答案']).toBe('A');
    expect(item?.['题型']).toBe('单选题');
    expect(item?.['题号']).toBeUndefined();
    expect(qid).toBeGreaterThan(0);
  });

  it('导出 format=raw 返回 items 数组（程序用契约）', async () => {
    const cookie = await register('rawexporter');
    const me = await DB.prepare('SELECT id FROM users WHERE username = ?').bind('rawexporter').first<{ id: number }>();
    await DB.prepare("UPDATE users SET role = 'admin' WHERE id = ?").bind(me?.id).run();
    await seedQuestion();

    const response = await get('/api/admin/export?format=raw', cookie);
    const data = (await response.json()) as { ok: boolean; items: { stem: string; answer: string[] }[] };
    expect(data.ok).toBe(true);
    const item = data.items.find((entry) => entry.stem === '集成测试题');
    expect(item?.answer).toEqual(['1']);
  });
});
describe('题库范围', () => {
  it('新用户默认不可见，授权后只在范围内看题、刷题、组卷，* 代表全部', async () => {
    const tag = stamp();
    const modA = '范围A-' + tag;
    const modB = '范围B-' + tag;
    const a1 = await seedModuleQuestion('范围题A1-' + tag, modA);
    const a2 = await seedModuleQuestion('范围题A2-' + tag, modA);
    const b1 = await seedModuleQuestion('范围题B1-' + tag, modB);
    const learner = await makeUser('scoped-' + tag, 'learner');
    const root = await makeUser('root-' + tag, 'admin');

    // 新用户默认什么都看不到
    const before = (await (await get('/api/questions?page=1', learner.cookie)).json()) as { total: number };
    expect(before.total).toBe(0);
    expect((await get('/api/questions/' + b1, learner.cookie)).status).toBe(404);
    const emptyStart = (await (await post('/api/practice/start', { mode: 'random', count: 3 }, learner.cookie)).json()) as {
      items: unknown[];
    };
    expect(emptyStart.items).toHaveLength(0);

    // 管理员把它授权到 modA
    const saved = await put('/api/admin/users/' + learner.id + '/scope', { modules: [modA] }, root.cookie);
    expect(saved.status).toBe(200);

    const list = (await (await get('/api/questions?page=1', learner.cookie)).json()) as {
      total: number;
      items: { id: number; module: string }[];
    };
    expect(list.total).toBe(2);
    expect(list.items.every((item) => item.module === modA)).toBe(true);
    expect(list.items.map((item) => item.id).sort((left, right) => left - right)).toEqual(
      [a1, a2].sort((left, right) => left - right),
    );

    // 越权看详情 / 判题都当作不存在
    expect((await get('/api/questions/' + b1, learner.cookie)).status).toBe(404);
    expect((await get('/api/practice/question/' + b1, learner.cookie)).status).toBe(404);
    const crossAnswer = await post(
      '/api/practice/answer',
      { qid: b1, answer: ['1'], mode: 'single', client_id: 'scope-' + tag },
      learner.cookie,
    );
    expect(crossAnswer.status).toBe(404);

    // 刷题只在授权模块内出题
    const start = (await (await post('/api/practice/start', { mode: 'random', count: 3 }, learner.cookie)).json()) as {
      items: { module: string }[];
    };
    expect(start.items).toHaveLength(2);
    expect(start.items.every((item) => item.module === modA)).toBe(true);

    // 组卷同样受限
    await post('/api/exam/start', { mode: 'exam', count: 10 }, learner.cookie);
    const current = (await (await get('/api/exam/current', learner.cookie)).json()) as {
      items: { module: string }[];
    };
    expect(current.items).toHaveLength(2);
    expect(current.items.every((item) => item.module === modA)).toBe(true);

    // 统计口径跟着范围走
    const modes = (await (await get('/api/modes', learner.cookie)).json()) as {
      total: number;
      modules: { module: string }[];
    };
    expect(modes.total).toBe(2);
    expect(modes.modules.map((row) => row.module)).toEqual([modA]);

    // 管理员不受限
    const adminList = (await (await get('/api/questions?page=1', root.cookie)).json()) as { total: number };
    expect(adminList.total).toBeGreaterThanOrEqual(3);

    // 清空范围 = 回到默认的不可见
    await put('/api/admin/users/' + learner.id + '/scope', { modules: [] }, root.cookie);
    const cleared = (await (await get('/api/questions?page=1', learner.cookie)).json()) as { total: number };
    expect(cleared.total).toBe(0);
    expect((await get('/api/questions/' + b1, learner.cookie)).status).toBe(404);

    // `*` = 授权全部（含未来新增模块）
    await put('/api/admin/users/' + learner.id + '/scope', { modules: ['*'] }, root.cookie);
    const restored = (await (await get('/api/questions?page=1', learner.cookie)).json()) as { total: number };
    expect(restored.total).toBeGreaterThanOrEqual(3);
    expect((await get('/api/questions/' + b1, learner.cookie)).status).toBe(200);
  });
});

describe('题目删除', () => {
  it('管理员批量删除并清理关联数据，练习者无权删除', async () => {
    const tag = stamp();
    const mod = '删除模块-' + tag;
    const q1 = await seedModuleQuestion('待删题1-' + tag, mod);
    const q2 = await seedModuleQuestion('待删题2-' + tag, mod);
    const learner = await makeUser('del-learner-' + tag, 'learner');
    const root = await makeUser('del-root-' + tag, 'admin');

    await DB.prepare('INSERT INTO history (user_id, question_id, user_answer, correct) VALUES (?, ?, ?, ?)')
      .bind(learner.id, q1, '1', 1)
      .run();
    await DB.prepare('INSERT INTO favorites (user_id, question_id) VALUES (?, ?)').bind(learner.id, q2).run();
    await DB.prepare('INSERT INTO review_schedule (user_id, question_id, due_date) VALUES (?, ?, ?)')
      .bind(learner.id, q1, '2026-01-01')
      .run();

    expect((await post('/api/admin/questions/bulk-delete', { ids: [q1] }, learner.cookie)).status).toBe(403);

    const result = (await (await post('/api/admin/questions/bulk-delete', { ids: [q1, q2, 999999] }, root.cookie)).json()) as {
      ok: boolean;
      requested: number;
      deleted: number;
    };
    expect(result.deleted).toBe(2);
    expect(result.requested).toBe(3);

    const left = await DB.prepare('SELECT COUNT(*) AS n FROM questions WHERE id IN (?, ?)')
      .bind(q1, q2)
      .first<{ n: number }>();
    expect(left?.n).toBe(0);
    const history = await DB.prepare('SELECT COUNT(*) AS n FROM history WHERE question_id = ?')
      .bind(q1)
      .first<{ n: number }>();
    expect(history?.n).toBe(0);
    const favorite = await DB.prepare('SELECT COUNT(*) AS n FROM favorites WHERE question_id = ?')
      .bind(q2)
      .first<{ n: number }>();
    expect(favorite?.n).toBe(0);
    const review = await DB.prepare('SELECT COUNT(*) AS n FROM review_schedule WHERE question_id = ?')
      .bind(q1)
      .first<{ n: number }>();
    expect(review?.n).toBe(0);

    const q3 = await seedModuleQuestion('单删题-' + tag, mod);
    expect((await del('/api/admin/questions/' + q3, root.cookie)).status).toBe(200);
    expect((await del('/api/admin/questions/' + q3, root.cookie)).status).toBe(404);
  });
});

describe('题库搜索', () => {
  it('答案参与检索：填空答案、正确选项内容可命中，干扰项不算', async () => {
    const tag = stamp();
    const cookie = await register('searcher-' + tag);
    const mod = '搜索模块-' + tag;
    const insert = async (stem: string, qtype: string, payload: unknown): Promise<number> => {
      const result = await DB.prepare(
        'INSERT INTO questions (stem, qtype, module, difficulty, explanation, payload) VALUES (?, ?, ?, ?, ?, ?)',
      )
        .bind(stem, qtype, mod, '简单', '', JSON.stringify(payload))
        .run();
      return Number(result.meta.last_row_id);
    };
    const blankId = await insert('最先提出马克思主义中国化的是谁？', '填空题', { options: [], answer: ['毛泽东'] });
    // 旧编辑器格式：填空答案存成选项 id，读取与搜索都应还原成文本
    const legacyId = await insert('旧格式填空-' + tag, '填空题', {
      options: [{ id: '1', description: '北京', explanation: '' }],
      answer: ['1'],
    });
    const choiceId = await insert('下列哪项是惰性气体？', '单选题', {
      options: [
        { id: '1', description: '氧气', explanation: '' },
        { id: '2', description: '氦气', explanation: '' },
      ],
      answer: ['2'],
    });

    const search = async (term: string): Promise<{ total: number; items: { id: number }[] }> => {
      const response = await get(
        '/api/questions?module=' + encodeURIComponent(mod) + '&search=' + encodeURIComponent(term),
        cookie,
      );
      expect(response.status).toBe(200);
      return (await response.json()) as { total: number; items: { id: number }[] };
    };

    expect((await search('毛泽东')).items.map((item) => item.id)).toEqual([blankId]);
    expect((await search('北京')).items.map((item) => item.id)).toEqual([legacyId]);
    expect((await search('氦气')).items.map((item) => item.id)).toEqual([choiceId]);
    expect((await search('氧气')).total).toBe(0);
    expect((await search('马克思主义')).items.map((item) => item.id)).toEqual([blankId]);
  });
});

describe('maintainer 角色权限', () => {
  it('admin 可创建 maintainer 并调整 learner/maintainer 角色，且撤销旧会话，禁止授予或修改 admin', async () => {
    const tag = stamp();
    const admin = await makeUser('m-admin-' + tag, 'admin');
    const learner = await makeUser('m-learner-' + tag, 'learner');

    const created = await post('/api/admin/users', {
      username: 'new-m-' + tag,
      password: 'password123',
      role: 'maintainer',
    }, admin.cookie);
    expect(created.status).toBe(201);
    const { id: newId } = await created.json<{ id: number }>();
    const createdRow = await DB.prepare('SELECT role FROM users WHERE id = ?').bind(newId).first<{ role: string }>();
    expect(createdRow?.role).toBe('maintainer');

    // 禁止通过接口创建或提升为 admin
    expect((await post('/api/admin/users', {
      username: 'bad-admin-' + tag,
      password: 'password123',
      role: 'admin',
    }, admin.cookie)).status).toBe(403);
    expect((await patch('/api/admin/users/' + learner.id, { role: 'admin' }, admin.cookie)).status).toBe(403);
    expect((await patch('/api/admin/users/' + admin.id, { role: 'maintainer' }, admin.cookie)).status).toBe(403);

    // 切换 learner -> maintainer，并撤销 learner 的旧会话（写操作返回 401 session_revoked）
    const promoted = await patch('/api/admin/users/' + learner.id, { role: 'maintainer' }, admin.cookie);
    expect(promoted.status).toBe(200);
    const afterPromote = await DB.prepare('SELECT role, session_version FROM users WHERE id = ?')
      .bind(learner.id).first<{ role: string; session_version: number }>();
    expect(afterPromote?.role).toBe('maintainer');
    expect(afterPromote?.session_version).toBe(1);
    expect((await post('/api/admin/questions', { stem: 'revoked-' + tag, options: [{ description: 'A' }, { description: 'B' }], answer: ['1'] }, learner.cookie)).status).toBe(401);

    // 再切回 learner
    expect((await patch('/api/admin/users/' + learner.id, { role: 'learner' }, admin.cookie)).status).toBe(200);
    const demoted = await DB.prepare('SELECT role FROM users WHERE id = ?').bind(learner.id).first<{ role: string }>();
    expect(demoted?.role).toBe('learner');
  });

  it('maintainer 无权管理用户或查看未监督学习者', async () => {
    const tag = stamp();
    const maintainer = await makeUser('m-only-' + tag, 'maintainer');
    const learner = await makeUser('m-target-' + tag, 'learner');

    expect((await get('/api/admin/users', maintainer.cookie)).status).toBe(403);
    expect((await post('/api/admin/users', { username: 'x-' + tag, password: 'password123' }, maintainer.cookie)).status).toBe(403);
    expect((await patch('/api/admin/users/' + learner.id, { password: 'password456' }, maintainer.cookie)).status).toBe(403);
    expect((await put('/api/admin/users/' + learner.id + '/scope', { modules: ['*'] }, maintainer.cookie)).status).toBe(403);
    expect((await del('/api/admin/users/' + learner.id, maintainer.cookie)).status).toBe(403);
    expect((await get('/api/learners/' + learner.id, maintainer.cookie)).status).toBe(403);
  });

  it('maintainer 不受模块范围限制，可管理题库、导入导出与模块列表', async () => {
    const tag = stamp();
    const mod = '维护模块-' + tag;
    const qid = await seedModuleQuestion('维护题-' + tag, mod);
    const maintainer = await makeUser('m-bank-' + tag, 'maintainer');
    const learner = await makeUser('m-bank-l-' + tag, 'learner');

    expect((await get('/api/admin/modules', learner.cookie)).status).toBe(403);
    const mods = await get('/api/admin/modules', maintainer.cookie);
    expect(mods.status).toBe(200);
    expect(await mods.json<{ modules: string[] }>()).toMatchObject({ modules: expect.arrayContaining([mod]) });

    // 即使 user_scopes 为空，maintainer 也能看到全部题库
    const list = await (await get('/api/questions?module=' + encodeURIComponent(mod), maintainer.cookie)).json<{ total: number }>();
    expect(list.total).toBe(1);
    const modes = await (await get('/api/modes', maintainer.cookie)).json<{ total: number }>();
    expect(modes.total).toBeGreaterThanOrEqual(1);
    const dash = await (await get('/api/dashboard', maintainer.cookie)).json<{ stats: { total: number } }>();
    expect(dash.stats.total).toBeGreaterThanOrEqual(1);

    // 增改查删 + 导入导出
    const created = await post('/api/admin/questions', {
      stem: '新增维护题-' + tag,
      qtype: '单选题',
      module: mod,
      options: [{ description: '甲', explanation: '' }, { description: '乙', explanation: '' }],
      answer: ['1'],
    }, maintainer.cookie);
    expect(created.status).toBe(201);
    const { id: createdId } = await created.json<{ id: number }>();
    expect((await get('/api/admin/questions/' + createdId, maintainer.cookie)).status).toBe(200);
    expect((await get('/api/admin/template', maintainer.cookie)).status).toBe(200);
    expect((await get('/api/admin/export', maintainer.cookie)).status).toBe(200);
    expect((await post('/api/admin/import', { dryRun: true, file: [{ 题干: '预览-' + tag, 题型: '判断题', 答案: '正确' }] }, maintainer.cookie)).status).toBe(200);
    expect((await del('/api/admin/questions/' + createdId, maintainer.cookie)).status).toBe(200);
    expect((await post('/api/admin/questions/bulk-delete', { ids: [qid] }, maintainer.cookie)).status).toBe(200);
  });

  it('maintainer 与 admin 共享题目反馈列表与处理状态', async () => {
    const tag = stamp();
    const mod = '反馈模块-' + tag;
    const qid = await seedModuleQuestion('反馈题-' + tag, mod);
    const admin = await makeUser('fb-admin-' + tag, 'admin');
    const maintainer = await makeUser('fb-m-' + tag, 'maintainer');
    const learner = await makeUser('fb-l-' + tag, 'learner');

    expect((await post('/api/questions/' + qid + '/feedback', { reason: '答案有误', note: '请核对-' + tag }, learner.cookie)).status).toBe(201);
    expect((await get('/api/admin/feedback?status=open', learner.cookie)).status).toBe(403);

    const mNav = await (await get('/api/nav', maintainer.cookie)).json<{ feedback_open: number }>();
    const aNav = await (await get('/api/nav', admin.cookie)).json<{ feedback_open: number }>();
    expect(mNav.feedback_open).toBeGreaterThanOrEqual(1);
    expect(aNav.feedback_open).toBe(mNav.feedback_open);

    const mList = await (await get('/api/admin/feedback?status=all', maintainer.cookie)).json<{ items: { id: number; question_id: number; status: string }[] }>();
    const item = mList.items.find((entry) => entry.question_id === qid);
    expect(item?.status).toBe('open');

    // maintainer 标记已处理，admin 立刻看到状态变为 done
    expect((await post('/api/admin/feedback/' + item!.id + '/resolve', {}, maintainer.cookie)).status).toBe(200);
    const aList = await (await get('/api/admin/feedback?status=all', admin.cookie)).json<{ items: { id: number; status: string }[] }>();
    expect(aList.items.find((entry) => entry.id === item!.id)?.status).toBe('done');
  });
});
