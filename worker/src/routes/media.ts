import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import type { AppEnv } from '../env';
import { first } from '../db';
import { requireUser } from '../guard';
import { TYPES, decodeImage, readBoundedJson } from '../domain/images';

export const media = new Hono<AppEnv>();

const CONTENT_TYPES: Record<string, string> = Object.fromEntries(
  Object.entries(TYPES).map(([type, ext]) => [ext, type]),
);
const FILENAME = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(png|jpg|webp|gif|avif)$/;

media.post('/admin/media', async (c) => {
  // Check the current database role, not the role cached in a signed session.
  const user = requireUser(c);
  const row = await first<{ role: string }>(c.env, 'SELECT role FROM users WHERE id = ?', user.uid);
  if (row?.role !== 'admin') throw new HTTPException(403, { message: 'forbidden' });
  const bucket = c.env.MEDIA_BUCKET;
  if (!bucket) return c.json({ ok: false, error: 'media_unavailable' }, 503);

  let body: unknown;
  try {
    body = await readBoundedJson(c.req.raw);
  } catch (error) {
    if (error instanceof HTTPException && error.status === 413) {
      return c.json({ ok: false, error: 'image_too_large' }, 413);
    }
    throw error;
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return c.json({ ok: false, error: 'invalid_input' }, 400);
  }
  const { data, type } = body as { data?: unknown; type?: unknown };
  let image: ReturnType<typeof decodeImage>;
  try { image = decodeImage(type, data); } catch (error) {
    if (error instanceof HTTPException) return c.json({ ok: false, error: error.message }, error.status);
    throw error;
  }
  const { bytes, mime } = image;

  const key = `images/${crypto.randomUUID()}.${TYPES[mime]}`;
  await bucket.put(key, bytes, { httpMetadata: { contentType: mime } });
  return c.json({ ok: true, key, url: new URL('/api/media/' + key, c.req.url).href });
});

// This is intentionally a public image host; possession of a URL permits reading.
media.on(['GET', 'HEAD'], '/media/images/:filename', async (c) => {
  const filename = c.req.param('filename');
  const match = FILENAME.exec(filename);
  if (!match) return c.json({ ok: false, error: 'not_found' }, 404);
  const bucket = c.env.MEDIA_BUCKET;
  if (!bucket) return c.json({ ok: false, error: 'media_unavailable' }, 503);
  const key = 'images/' + filename;
  let object: R2Object | null;
  let stream: ReadableStream | null = null;
  if (c.req.method === 'HEAD') {
    object = await bucket.head(key);
  } else {
    const result = await bucket.get(key);
    object = result;
    stream = result?.body ?? null;
  }
  if (!object) return c.json({ ok: false, error: 'not_found' }, 404);

  // Never copy stored HTTP metadata: legacy objects may contain active MIME types.
  const headers = new Headers({
    'Content-Type': CONTENT_TYPES[match[1]!]!,
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'public, max-age=31536000, immutable',
    'ETag': object.httpEtag,
    'Content-Length': String(object.size),
  });
  const validators = c.req.header('If-None-Match');
  const unchanged = validators?.split(',').some((value) => {
    const tag = value.trim();
    return tag === '*' || tag.replace(/^W\//, '') === object.httpEtag;
  });
  if (unchanged) {
    await stream?.cancel();
    headers.delete('Content-Length');
    return new Response(null, { status: 304, headers });
  }
  return new Response(stream, { headers });
});
