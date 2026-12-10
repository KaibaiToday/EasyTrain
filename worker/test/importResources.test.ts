import { env, SELF } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import app from '../src/index';
import type { Env } from '../src/env';
import { COOKIE_NAME, secretOf, signSession } from '../src/session';
import sample from '../../docs/questions-with-resources.example.json';

const BASE = 'https://example.com';
const bindings = env as unknown as Env & { MEDIA_BUCKET: R2Bucket };
const PNG = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3]);
function base64(bytes: Uint8Array): string {
  let binary = '';
  for (let index = 0; index < bytes.length; index += 8192) binary += String.fromCharCode(...bytes.subarray(index, index + 8192));
  return btoa(binary);
}
const image = (bytes = PNG) => ({ type: 'image/png', data: base64(bytes) });
const token = (id = 'diagram') => `[!image:resource:${id}|图注]`;
const question = (stem = '资源题') => ({ 题干: stem, 题型: '单选题', 选项: ['甲', '乙'], 答案: 'A' });
async function cookie() {
  const result = await bindings.DB.prepare('INSERT INTO users (username, password_hash, role) VALUES (?, ?, ?)')
    .bind('resources-' + crypto.randomUUID(), 'test', 'admin').run();
  const session = await signSession({ uid: Number(result.meta.last_row_id), role: 'admin', exp: Math.floor(Date.now() / 1000) + 3600 }, secretOf(bindings));
  return COOKIE_NAME + '=' + session;
}
async function request(body: unknown, custom: Env = bindings) {
  return app.request(BASE + '/api/admin/import', {
    method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: await cookie() }, body: JSON.stringify(body),
  }, custom);
}
async function count() {
  return (await bindings.DB.prepare('SELECT COUNT(*) AS n FROM questions').first<{ n: number }>())!.n;
}
async function keys() { return (await bindings.MEDIA_BUCKET.list()).objects.map((object) => object.key).sort(); }
async function keyOf(bytes = PNG) {
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  const hash = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('').slice(0, 32);
  return `images/${hash.slice(0, 8)}-${hash.slice(8, 12)}-${hash.slice(12, 16)}-${hash.slice(16, 20)}-${hash.slice(20)}.png`;
}

describe('JSON import resources with real workerd R2 and D1', () => {
  it('previews and confirms the published JSON example', async () => {
    const before = await count();
    expect(await (await request({ dryRun: true, file: sample })).json()).toMatchObject({ ok: true, valid: 1, invalid: 0, issues: [], resources: { total: 1, referenced: 1, uploaded: 0 } });
    expect(await count()).toBe(before);
    expect(await (await request({ file: sample })).json()).toMatchObject({ ok: true, created: 1, resources: { total: 1, referenced: 1, uploaded: 1 } });
  });

  it('downloads an empty template and ignores underscore-prefixed instructions on import', async () => {
    const response = await SELF.fetch(BASE + '/api/admin/template', { headers: { Cookie: await cookie() } });
    expect(response.status).toBe(200);
    const file = await response.json() as Record<string, unknown>;
    expect(file.resources).toEqual({});
    expect(file.题目).toEqual([]);
    expect(file._图片资源模板).toMatchObject({
      resources: { figure1: { type: 'image/png', data: sample.resources.figure1.data } },
      题目: [{ 题型: '判断题', 答案: '正确' }],
    });
    expect(file._字段).toMatchObject({ resources: {
      位置: expect.stringContaining('顶层对象'), type: expect.stringContaining('image/png'),
      data: expect.stringContaining('纯 base64'), reference: expect.stringContaining('[!image:resource:figure1|示意图]'),
    } });
    const before = { count: await count(), keys: await keys() };
    expect(await (await request({ dryRun: true, file })).json()).toMatchObject({
      ok: true, received: 0, valid: 0, invalid: 0, preview: [], resources: { total: 0, referenced: 0, uploaded: 0 },
    });
    const confirm = await request({ file });
    expect(confirm.status).toBe(400);
    expect(await confirm.json()).toMatchObject({ ok: false, error: 'no_valid_question', received: 0 });
    expect(await count()).toBe(before.count);
    expect(await keys()).toEqual(before.keys);
  });

  it('previews and confirms the copied image template as a file', async () => {
    const response = await SELF.fetch(BASE + '/api/admin/template', { headers: { Cookie: await cookie() } });
    const template = await response.json() as { _图片资源模板: typeof sample };
    const file = template._图片资源模板;
    expect(file.题目).toHaveLength(1);
    const [example] = file.题目;
    if (!example) throw new Error('image template question is missing');
    expect(example.题干).toContain('【示例，复制到顶层后使用】');
    expect(example.题干).toContain('[!image:resource:figure1|示意图]');
    const bytes = Uint8Array.from(atob(file.resources.figure1.data), (character) => character.charCodeAt(0));
    // PNG signature and IHDR dimensions: the embedded example is a real 1×1 PNG.
    expect([...bytes.subarray(0, 8)]).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);
    expect(new DataView(bytes.buffer).getUint32(16)).toBe(1);
    expect(new DataView(bytes.buffer).getUint32(20)).toBe(1);
    const before = { count: await count(), keys: await keys() };
    const preview = await request({ dryRun: true, file });
    expect(preview.status).toBe(200);
    expect(await preview.json()).toMatchObject({
      ok: true, received: 1, valid: 1, invalid: 0, issues: [],
      preview: [{ qtype: '判断题', answer: '正确' }], resources: { total: 1, referenced: 1, uploaded: 0 },
    });
    expect(await count()).toBe(before.count);
    expect(await keys()).toEqual(before.keys);
    const imageKey = await keyOf(bytes);
    const confirm = await request({ file });
    expect(confirm.status).toBe(200);
    expect(await confirm.json()).toMatchObject({ ok: true, created: 1, resources: {
      total: 1, referenced: 1, uploaded: before.keys.includes(imageKey) ? 0 : 1,
    } });
    expect(await count()).toBe(before.count + 1);
    const url = new URL('/api/media/' + imageKey, BASE).href;
    const stored = await bindings.DB.prepare('SELECT stem, qtype FROM questions WHERE stem = ?')
      .bind(example.题干.replace('resource:figure1', url)).first();
    expect(stored).toMatchObject({ qtype: '判断题' });
    const uploaded = await SELF.fetch(url);
    expect(uploaded.status).toBe(200);
    expect(new Uint8Array(await uploaded.arrayBuffer())).toEqual(bytes);
  });

  it('uploads only actual parsed fields and preserves non-rendered or escaped tokens', async () => {
    const bytes = new Uint8Array([...PNG, 44]);
    const response = await request({ file: { resources: { unused: image(bytes) }, 题目: [{
      ...question('忽略字段'), stem: token('unused'), 总解析: '$$' + token('unused') + '$$',
      选项: ['甲', '乙', { 解析: token('unused') }],
    }, question('双转义\\\\' + token('missing')), question('[!image:resource:missing|图|x|y]')] } });
    expect(await response.json()).toMatchObject({ ok: true, created: 3, resources: { total: 1, referenced: 0, uploaded: 0 } });
    expect(await bindings.MEDIA_BUCKET.head(await keyOf(bytes))).toBeNull();
  });
  it('uploads on a local HTTP origin while preserving request-origin URLs', async () => {
    const bytes = new Uint8Array([...PNG, 45]);
    const response = await app.request('http://127.0.0.1:8787/api/admin/import', {
      method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: await cookie() },
      body: JSON.stringify({ file: { resources: { diagram: image(bytes) }, 题目: [question('本地' + token())] } }),
    }, bindings);
    expect(await response.json()).toMatchObject({ ok: true, created: 1, resources: { referenced: 1, uploaded: 1 } });
    expect(await bindings.MEDIA_BUCKET.head(await keyOf(bytes))).not.toBeNull();
    const expected = `本地[!image:http://127.0.0.1:8787/api/media/${await keyOf(bytes)}|图注]`;
    expect(await bindings.DB.prepare('SELECT id FROM questions WHERE stem = ?').bind(expected).first()).not.toBeNull();
  });

  it('previews substituted tokens without R2 or D1 side effects or URL lint', async () => {
    const before = { count: await count(), keys: await keys() };
    const response = await request({ dryRun: true, file: { resources: { diagram: image() }, 题目: [question('看图' + token())] } });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ ok: true, valid: 1, invalid: 0, issues: [], resources: { total: 1, referenced: 1, uploaded: 0 } });
    expect(await count()).toBe(before.count);
    expect(await keys()).toEqual(before.keys);
  });

  it('substitutes stem, options, explanations, option-content answer and thumbnail with shared hash URLs', async () => {
    const expected = new URL('/api/media/' + await keyOf(), BASE).href;
    const thumb = `[!image:resource:diagram|图注|resource:thumb]`;
    const file = { resources: { diagram: image(), thumb: image(), unused: image(new Uint8Array([...PNG, 7])) }, 题目: [{
      ...question('题干' + thumb), 模块: 'resource:diagram', 总解析: token(),
      选项: [{ 内容: token(), 解析: token() }, { 内容: '普通resource:diagram', 解析: '普通字符串' }], 答案: token(),
    }, { 题干: '填空' + token(), 题型: '填空题', 答案: token() }] };
    const response = await request({ file });
    expect(await response.json()).toMatchObject({ ok: true, created: 2, issues: [], resources: { total: 3, referenced: 2, uploaded: 1 } });
    const stored = await bindings.DB.prepare('SELECT * FROM questions WHERE stem = ?').bind(`题干[!image:${expected}|图注|${expected}]`).first<Record<string, string>>();
    expect(stored).not.toBeNull();
    expect(stored!.module).toBe('resource:diagram');
    expect(stored!.explanation).toBe(`[!image:${expected}|图注]`);
    expect(JSON.parse(stored!.payload!)).toEqual({ options: [
      { id: '1', description: `[!image:${expected}|图注]`, explanation: `[!image:${expected}|图注]` },
      { id: '2', description: '普通resource:diagram', explanation: '普通字符串' },
    ], answer: ['1'] });
    const blank = await bindings.DB.prepare('SELECT payload FROM questions WHERE stem = ?').bind('填空' + `[!image:${expected}|图注]`).first<{ payload: string }>();
    expect(JSON.parse(blank!.payload).answer).toEqual([`[!image:${expected}|图注]`]);
    const fetched = await SELF.fetch(expected);
    expect(fetched.status).toBe(200);
    expect(new Uint8Array(await fetched.arrayBuffer())).toEqual(PNG);
    expect(await bindings.MEDIA_BUCKET.head(await keyOf(new Uint8Array([...PNG, 7])))).toBeNull();
    const repeat = await request({ file });
    expect(await repeat.json()).toMatchObject({ resources: { uploaded: 0 } });
  });

  it('does not upload resources referenced only by invalid or skipped questions', async () => {
    const first = new Uint8Array([...PNG, 10]);
    const second = new Uint8Array([...PNG, 11]);
    const stem = '重复-' + crypto.randomUUID();
    await request({ file: [question(stem)] });
    const result = await request({ onDuplicate: 'skip', file: { resources: { diagram: image(first), bad: image(second) }, 题目: [
      { ...question(stem), 总解析: token() }, { 题干: '无效' + token('bad'), 选项: [], 答案: '' },
    ] } });
    expect(await result.json()).toMatchObject({ created: 0, skipped: 1, invalid: 1, resources: { total: 2, referenced: 0, uploaded: 0 } });
    expect(await bindings.MEDIA_BUCKET.head(await keyOf(first))).toBeNull();
    expect(await bindings.MEDIA_BUCKET.head(await keyOf(second))).toBeNull();
    const file = { resources: { diagram: image(first) }, 题目: [question('稳定' + token())] };
    expect(await (await request({ file, onDuplicate: 'skip' })).json()).toMatchObject({ created: 1, resources: { uploaded: 1 } });
    expect(await (await request({ file, onDuplicate: 'skip' })).json()).toMatchObject({ created: 0, skipped: 1, resources: { referenced: 0, uploaded: 0 } });
  });

  it.each([
    { resources: { 'bad/name': image() }, 题目: [question()] },
    { resources: { diagram: { type: 'image/svg+xml', data: btoa('<svg/>') } }, 题目: [question()] },
    { resources: { diagram: { type: 'image/png', data: 'AB==' } }, 题目: [question()] },
    { resources: { diagram: { type: 'image/jpeg', data: base64(PNG) } }, 题目: [question()] },
    { resources: [], 题目: [question()] },
    { 题目: [question(token('missing'))] },
    { 题目: [question('[!image:https://example.com/x.png|图|resource:missing]')] },
    { resources: Object.fromEntries(Array.from({ length: 51 }, (_, i) => ['r' + i, image()])), 题目: [question()] },
  ])('blocks the entire file for invalid resources or missing references %#', async (file) => {
    const before = { count: await count(), keys: await keys() };
    const preview = await request({ dryRun: true, file });
    const result = await preview.json() as { issues: unknown[] };
    expect(result).toMatchObject({ ok: true, blocking: true, valid: 0, resources: { uploaded: 0 } });
    expect(result.issues).toContainEqual(expect.objectContaining({ index: 0, field: 'resources', fatal: true }));
    const confirm = await request({ file });
    expect(confirm.status).toBe(400);
    expect(await confirm.json()).toMatchObject({ ok: false, error: 'invalid_resources' });
    expect(await count()).toBe(before.count);
    expect(await keys()).toEqual(before.keys);
  });

  it('checks per-image and total decoded limits, including unused resources', async () => {
    const oversized = new Uint8Array(5 * 1024 * 1024 + 1); oversized.set(PNG);
    const one = await request({ dryRun: true, file: { resources: { large: image(oversized) }, 题目: [question()] } });
    expect(await one.json()).toMatchObject({ blocking: true, valid: 0 });
    const bytes = new Uint8Array(5 * 1024 * 1024); bytes.set(PNG);
    const total = await request({ dryRun: true, file: { resources: { a: image(bytes), b: image(bytes), c: image() }, 题目: [question()] } });
    expect(await total.json()).toMatchObject({ blocking: true, issues: [expect.objectContaining({ message: expect.stringContaining('10 MiB') })] });
  });

  it('enforces 16 MiB envelope with Content-Length and without it, cancelling a stream', async () => {
    const auth = await cookie();
    const headers = { 'Content-Type': 'application/json', Cookie: auth };
    const declared = await app.request(BASE + '/api/admin/import', { method: 'POST', headers: { ...headers, 'Content-Length': String(16 * 1024 * 1024 + 1) }, body: '{}' }, bindings);
    expect(declared.status).toBe(413);
    let cancelled = false;
    const stream = new ReadableStream<Uint8Array>({ pull(controller) { controller.enqueue(new Uint8Array(1024 * 1024)); }, cancel() { cancelled = true; } });
    const input = new Request(BASE + '/api/admin/import', { method: 'POST', headers, body: stream });
    expect(input.headers.has('Content-Length')).toBe(false);
    const response = await app.fetch(input, bindings);
    expect(response.status).toBe(413);
    expect(await response.json()).toEqual({ ok: false, error: 'import_too_large' });
    expect(cancelled).toBe(true);
  });

  it('blocks referenced resources when unbound but accepts unused and escaped resources', async () => {
    const unbound = { ...bindings, MEDIA_BUCKET: undefined };
    const file = { resources: { diagram: image() }, 题目: [question(token())] };
    const preview = await request({ dryRun: true, file }, unbound);
    expect(await preview.json()).toMatchObject({ ok: true, blocking: true, issues: [expect.objectContaining({ message: expect.stringContaining('MEDIA_BUCKET') })] });
    expect((await request({ file }, unbound)).status).toBe(400);
    const escaped = await request({ file: { resources: { diagram: image() }, 题目: [question('转义\\' + token())] } }, unbound);
    expect(await escaped.json()).toMatchObject({ ok: true, resources: { total: 1, referenced: 0, uploaded: 0 } });
  });

  it('finishes every upload before D1 and reports failed puts without deleting shared hashes', async () => {
    const before = await count();
    const bytes = new Uint8Array([...PNG, 31]);
    let calls = 0;
    const failingBucket = {
      head: (key: string) => bindings.MEDIA_BUCKET.head(key),
      async put(key: string, value: Uint8Array, options: R2PutOptions) {
        expect(await count()).toBe(before);
        if (++calls === 2) throw new Error('R2 unavailable');
        return bindings.MEDIA_BUCKET.put(key, value, options);
      },
    } as unknown as R2Bucket;
    const response = await request({ file: { resources: { first: image(bytes), second: image(new Uint8Array([...PNG, 32])) }, 题目: [question(token('first') + token('second'))] } }, { ...bindings, MEDIA_BUCKET: failingBucket });
    expect(response.status).toBe(502);
    expect(await response.json()).toMatchObject({ error: 'resource_upload_failed', resources: { uploaded: 1 } });
    expect(await count()).toBe(before);
    expect(await bindings.MEDIA_BUCKET.head(await keyOf(bytes))).not.toBeNull();
  });

  it('keeps legacy array, English, CSV, exports, and update imports compatible', async () => {
    for (const input of [
      { entries: [{ stem: 'legacy English', options: ['a', 'b'], answer: 'A' }] },
      { file: [question('旧数组')] },
      { csv: '题干,题型,答案,A,B\nCSV旧格式,单选题,A,甲,乙\n' },
    ]) expect(await (await request(input)).json()).toMatchObject({ ok: true, created: 1, resources: { total: 0, referenced: 0, uploaded: 0 } });
    const auth = await cookie();
    const template = await SELF.fetch(BASE + '/api/admin/template', { headers: { Cookie: auth } });
    expect(await template.json()).toMatchObject({ resources: {}, 题目: [] });
    const exported = await SELF.fetch(BASE + '/api/admin/export?id=1', { headers: { Cookie: auth } });
    const file = await exported.json();
    expect(await (await request({ file, onDuplicate: 'update' })).json()).toMatchObject({ ok: true, created: 0, updated: await count() });
  });
});
