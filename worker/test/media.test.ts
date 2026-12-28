import { env, SELF } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import app from '../src/index';
import type { Env } from '../src/env';
import { COOKIE_NAME, secretOf, signSession } from '../src/session';

const BASE = 'https://example.com';
const bindings = env as unknown as Env & { MEDIA_BUCKET: R2Bucket };
const MAX_BYTES = 5 * 1024 * 1024;
const PNG = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3]);
const samples = [
  { type: 'image/png', ext: 'png', bytes: PNG },
  { type: 'image/jpeg', ext: 'jpg', bytes: new Uint8Array([255, 216, 255, 224, 1]) },
  { type: 'image/gif', ext: 'gif', bytes: new TextEncoder().encode('GIF89a1234') },
  { type: 'image/webp', ext: 'webp', bytes: new Uint8Array([82, 73, 70, 70, 4, 0, 0, 0, 87, 69, 66, 80]) },
  { type: 'image/avif', ext: 'avif', bytes: new Uint8Array([0, 0, 0, 20, 102, 116, 121, 112, 109, 105, 102, 49, 0, 0, 0, 0, 97, 118, 105, 102]) },
];

function base64(bytes: Uint8Array): string {
  let binary = '';
  for (let offset = 0; offset < bytes.length; offset += 8192) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 8192));
  }
  return btoa(binary);
}

async function user(role: 'admin' | 'maintainer' | 'learner', signedRole = role) {
  const result = await bindings.DB.prepare('INSERT INTO users (username, password_hash, role) VALUES (?, ?, ?)')
    .bind('media-' + crypto.randomUUID(), 'test-hash', role).run();
  const id = Number(result.meta.last_row_id);
  const token = await signSession({ uid: id, role: signedRole, exp: Math.floor(Date.now() / 1000) + 3600 }, secretOf(bindings));
  return { id, cookie: COOKIE_NAME + '=' + token };
}

function upload(body: unknown, cookie?: string, headers: Record<string, string> = {}) {
  return SELF.fetch(BASE + '/api/admin/media', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}), ...headers },
    body: JSON.stringify(body),
  });
}

const valid = () => ({ type: 'image/png', data: base64(PNG) });
const path = (ext = 'png') => '/api/media/images/' + crypto.randomUUID() + '.' + ext;

type Uploaded = { ok: boolean; key: string; url: string };

describe('public R2 question images', () => {
  it('requires a session and the current database admin or maintainer role', async () => {
    expect((await upload(valid())).status).toBe(401);
    const learner = await user('learner');
    expect((await upload(valid(), learner.cookie)).status).toBe(403);
    const stale = await user('learner', 'admin');
    expect((await upload(valid(), stale.cookie)).status).toBe(403);
    const staleMaintainer = await user('learner', 'maintainer');
    expect((await upload(valid(), staleMaintainer.cookie)).status).toBe(403);
    const maintainer = await user('maintainer');
    expect((await upload(valid(), maintainer.cookie)).status).toBe(200);
    const deleted = await user('admin');
    await bindings.DB.prepare('DELETE FROM users WHERE id = ?').bind(deleted.id).run();
    expect((await upload(valid(), deleted.cookie)).status).toBe(401);
  });

  it('keeps JSON CSRF and session revocation protection on uploads', async () => {
    const account = await user('admin');
    expect((await upload(valid(), account.cookie, { Origin: 'https://evil.example' })).status).toBe(403);
    expect((await upload(valid(), account.cookie, { 'Content-Type': 'text/plain' })).status).toBe(415);
    await bindings.DB.prepare('UPDATE users SET session_version = session_version + 1 WHERE id = ?').bind(account.id).run();
    expect((await upload(valid(), account.cookie)).status).toBe(401);
  });

  it.each(samples)('uploads and publicly reads $type with a generated .$ext key', async ({ type, ext, bytes }) => {
    const account = await user('admin');
    const response = await upload({ type, data: base64(bytes) }, account.cookie);
    expect(response.status).toBe(200);
    const result = await response.json() as Uploaded;
    expect(result.ok).toBe(true);
    expect(result.key).toMatch(new RegExp('^images/[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\\.' + ext + '$'));
    expect(result.url).toBe(new URL('/api/media/' + result.key, BASE).href);
    const stored = await bindings.MEDIA_BUCKET.get(result.key);
    expect(stored).not.toBeNull();
    expect(stored!.httpMetadata?.contentType).toBe(type);
    expect(new Uint8Array(await stored!.arrayBuffer())).toEqual(bytes);
    const image = await SELF.fetch(result.url);
    expect(image.status).toBe(200);
    expect(image.headers.get('Content-Type')).toBe(type);
    expect(image.headers.get('Content-Length')).toBe(String(bytes.length));
    expect(image.headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(image.headers.get('Cache-Control')).toBe('public, max-age=31536000, immutable');
    expect(new Uint8Array(await image.arrayBuffer())).toEqual(bytes);
  });

  it('rejects malformed JSON, invalid fields, malformed base64, and data URLs', async () => {
    const { cookie } = await user('admin');
    const malformed = await SELF.fetch(BASE + '/api/admin/media', {
      method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: cookie }, body: '{',
    });
    expect(malformed.status).toBe(400);
    for (const body of [null, [], {}, { type: 4, data: 'AA==' }, { type: 'image/svg+xml', data: 'AA==' }, { type: 'image/png; charset=utf-8', data: 'AA==' }]) {
      expect([400, 415]).toContain((await upload(body, cookie)).status);
    }
    for (const data of ['', null, 2, '!!!=', 'a', 'AA', 'AB==', 'AAAA\n', 'data:image/png;base64,' + base64(PNG)]) {
      expect((await upload({ type: 'image/png', data }, cookie)).status).toBe(400);
    }
  });

  it.each(samples)('rejects content that does not match $type', async ({ type }) => {
    const { cookie } = await user('admin');
    expect((await upload({ type, data: btoa('<script>alert(1)</script>') }, cookie)).status).toBe(400);
    expect((await upload({ type, data: base64(new Uint8Array([137, 80])) }, cookie)).status).toBe(400);
  });

  it('rejects mismatched allowed MIME, fake AVIF brands, and invalid AVIF box lengths', async () => {
    const { cookie } = await user('admin');
    expect((await upload({ type: 'image/jpeg', data: base64(PNG) }, cookie)).status).toBe(400);
    const invalidAvif = [
      new Uint8Array([0, 0, 0, 16, 102, 116, 121, 112, 109, 105, 102, 49, 97, 118, 105, 102]),
      new Uint8Array([0, 0, 1, 0, 102, 116, 121, 112, 97, 118, 105, 102, 0, 0, 0, 0]),
    ];
    for (const bytes of invalidAvif) {
      expect((await upload({ type: 'image/avif', data: base64(bytes) }, cookie)).status).toBe(400);
    }
  });

  it('accepts exactly 5 MiB and rejects larger decoded images or oversized request envelopes', async () => {
    const { cookie } = await user('admin');
    const bytes = new Uint8Array(MAX_BYTES);
    bytes.set(PNG);
    const exact = await upload({ type: 'image/png', data: base64(bytes) }, cookie);
    expect(exact.status).toBe(200);
    const result = await exact.json() as Uploaded;
    expect((await bindings.MEDIA_BUCKET.head(result.key))?.size).toBe(MAX_BYTES);
    const oversized = new Uint8Array(MAX_BYTES + 1);
    oversized.set(PNG);
    expect((await upload({ type: 'image/png', data: base64(oversized) }, cookie)).status).toBe(413);
    expect((await upload({ type: 'image/png', data: 'A'.repeat(4 * Math.ceil(MAX_BYTES / 3) + 4) }, cookie)).status).toBe(413);
    expect((await upload({ ...valid(), padding: 'x'.repeat(7 * 1024 * 1024) }, cookie)).status).toBe(413);
    let cancelled = false;
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) { controller.enqueue(new Uint8Array(1024 * 1024)); },
      cancel() { cancelled = true; },
    });
    const request = new Request(BASE + '/api/admin/media', {
      method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: cookie }, body: stream,
    });
    expect(request.headers.has('Content-Length')).toBe(false);
    const streamed = await app.fetch(request, bindings);
    expect(streamed.status).toBe(413);
    expect(await streamed.json()).toEqual({ ok: false, error: 'image_too_large' });
    expect(cancelled).toBe(true);
  });

  it('serves safe headers from the key rather than hostile stored metadata, with HEAD and conditional GET', async () => {
    const imagePath = path();
    const key = imagePath.replace('/api/media/', '');
    await bindings.MEDIA_BUCKET.put(key, PNG, {
      httpMetadata: { contentType: 'text/html', cacheControl: 'no-store', contentDisposition: 'attachment; filename=evil.html', contentEncoding: 'gzip' },
    });
    const image = await SELF.fetch(BASE + imagePath);
    expect(image.status).toBe(200);
    expect(image.headers.get('Content-Type')).toBe('image/png');
    expect(image.headers.get('Content-Encoding')).toBeNull();
    expect(image.headers.get('Content-Disposition')).toBeNull();
    expect(image.headers.get('Cache-Control')).toBe('public, max-age=31536000, immutable');
    expect(image.headers.get('X-Content-Type-Options')).toBe('nosniff');
    const etag = image.headers.get('ETag');
    expect(etag).toMatch(/^".+"$/);
    await image.arrayBuffer();
    const head = await SELF.fetch(BASE + imagePath, { method: 'HEAD' });
    expect(head.status).toBe(200);
    expect(await head.text()).toBe('');
    for (const header of ['Content-Type', 'Content-Length', 'Cache-Control', 'ETag', 'X-Content-Type-Options']) {
      expect(head.headers.get(header)).toBe(image.headers.get(header));
    }
    for (const validator of [etag!, 'W/' + etag, '"different", W/' + etag, '*']) {
      const cached = await SELF.fetch(BASE + imagePath, { headers: { 'If-None-Match': validator } });
      expect(cached.status).toBe(304);
      expect(await cached.text()).toBe('');
      expect(cached.headers.get('ETag')).toBe(etag);
      expect(cached.headers.get('Cache-Control')).toBe(image.headers.get('Cache-Control'));
    }
    const conditionalHead = await SELF.fetch(BASE + imagePath, { method: 'HEAD', headers: { 'If-None-Match': etag! } });
    expect(conditionalHead.status).toBe(304);
    const changed = await SELF.fetch(BASE + imagePath, { headers: { 'If-None-Match': '"different"' } });
    expect(changed.status).toBe(200);
    await changed.arrayBuffer();
  });

  it('returns 404 for missing objects and rejects arbitrary keys even if stored in R2', async () => {
    expect((await SELF.fetch(BASE + path())).status).toBe(404);
    expect((await SELF.fetch(BASE + path(), { method: 'HEAD' })).status).toBe(404);
    for (const filename of ['plain.png', crypto.randomUUID() + '.svg', crypto.randomUUID() + '.html', crypto.randomUUID() + '.PNG', crypto.randomUUID() + '.png%2Fextra', '..%2Fsecret.png']) {
      await bindings.MEDIA_BUCKET.put('images/' + filename, '<html>unsafe</html>');
      expect((await SELF.fetch(BASE + '/api/media/images/' + filename)).status).toBe(404);
    }
    expect((await SELF.fetch(BASE + '/api/media/private/' + crypto.randomUUID() + '.png')).status).toBe(404);
  });

  it('returns 503 without a bucket while preserving upload authorization and filename validation', async () => {
    const unbound = { ...bindings, MEDIA_BUCKET: undefined };
    const { cookie } = await user('admin');
    const response = await app.request(BASE + '/api/admin/media', {
      method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: cookie }, body: JSON.stringify(valid()),
    }, unbound);
    expect(response.status).toBe(503);
    expect((await app.request(BASE + '/api/admin/media', { method: 'POST' }, unbound)).status).toBe(401);
    for (const method of ['GET', 'HEAD']) {
      expect((await app.request(BASE + path(), { method }, unbound)).status).toBe(503);
    }
    expect((await app.request(BASE + '/api/media/images/no.png', {}, unbound)).status).toBe(404);
  });
});
