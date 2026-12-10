import { HTTPException } from 'hono/http-exception';
import { parseRich } from '@easytrain/shared';
import { decodeImage } from './images';
import { questionsOf, type ParsedQuestion, type ParseIssue } from './questionFile';

export const MAX_IMPORT_BODY = 16 * 1024 * 1024;
const RESOURCE_NAME = /^[A-Za-z0-9_.-]{1,100}$/;
const MAX_TOTAL = 10 * 1024 * 1024;
type Resource = ReturnType<typeof decodeImage> & { key: string; url: string };
const TEXT_KEYS = new Set([
  '题干', '题目', 'stem', 'title', 'question', '总解析', '解析', 'explanation', 'analysis',
  '选项', 'options', 'choices', '答案', 'answer', 'answers', 'key',
  '内容', '选项内容', 'description', 'text', 'label', 'value', '说明',
]);
const record = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

/** Rewrite only image tokens in question text, including option-content answers. */
function rewrite(value: unknown, resolve: (id: string) => string): unknown {
  if (typeof value === 'string') {
    return value.replace(/\[!image:([^\]\r\n]*)\]/g, (token: string, body: string, offset: number) => {
      if (offset > 0 && value[offset - 1] === '\\') return token;
      const parts = body.split('|');
      if (parts.length > 3) return token;
      // src and the optional third segment are URLs; the caption is ordinary text.
      for (const index of [0, 2]) {
        const part = parts[index]?.trim();
        if (part?.startsWith('resource:')) parts[index] = resolve(part.slice('resource:'.length));
      }
      return '[!image:' + parts.join('|') + ']';
    });
  }
  if (Array.isArray(value)) return value.map((item) => rewrite(item, resolve));
  if (record(value)) return Object.fromEntries(Object.entries(value).map(([key, item]) => [
    key, TEXT_KEYS.has(key.trim().toLowerCase()) ? rewrite(item, resolve) : item,
  ]));
  return value;
}

export async function prepareImportResources(source: unknown, origin: string, available: boolean) {
  const issues: ParseIssue[] = [];
  const issue = (message: string) => issues.push({ index: 0, field: 'resources', message, fatal: true });
  const resources = new Map<string, Resource>();
  const raw = record(source) ? source.resources : undefined;
  const entries = record(raw) ? Object.entries(raw) : [];
  if (raw !== undefined && !record(raw)) issue('resources 必须是资源名到 {type,data} 的对象');
  if (entries.length > 50) issue('resources 最多允许 50 个资源');
  let totalBytes = 0;
  if (entries.length <= 50) for (const [id, value] of entries) {
    if (!RESOURCE_NAME.test(id)) { issue('资源名不合法：' + id.slice(0, 100)); continue; }
    if (!record(value)) { issue('资源 ' + id + ' 必须为 {type,data} 对象'); continue; }
    try {
      const image = decodeImage(value.type, value.data);
      totalBytes += image.bytes.byteLength;
      if (totalBytes > MAX_TOTAL) { issue('resources 总解码大小不得超过 10 MiB'); break; }
      const digest = await crypto.subtle.digest('SHA-256', image.bytes);
      const hash = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('').slice(0, 32);
      const name = `${hash.slice(0, 8)}-${hash.slice(8, 12)}-${hash.slice(12, 16)}-${hash.slice(16, 20)}-${hash.slice(20)}`;
      const key = `images/${name}.${image.ext}`;
      resources.set(id, { ...image, key, url: new URL('/api/media/' + key, origin).href });
    } catch (error) {
      issue('资源 ' + id + '：' + (error instanceof HTTPException ? error.message : 'invalid_image'));
    }
  }

  const refsByEntry: Set<string>[] = [];
  const missing = new Set<string>();
  const { list } = questionsOf(source);
  const rewritten = list.map((entry) => {
    const refs = new Set<string>();
    refsByEntry.push(refs);
    return rewrite(entry, (id) => {
      refs.add(id);
      const resource = resources.get(id);
      if (!RESOURCE_NAME.test(id) || !resource) { missing.add(id); return 'resource:' + id; }
      return resource.url;
    });
  });
  for (const id of missing) issue('图片引用的资源缺失或无效：' + id.slice(0, 100));
  if (!available && refsByEntry.some((refs) => refs.size)) issue('MEDIA_BUCKET 未绑定，无法导入被引用的 resources 图片');
  // Preserve malformed-file diagnostics rather than turning every bad source into an empty array.
  const normalized = questionsOf(source).error ? source : rewritten;
  return { source: normalized, resources, refsByEntry, total: entries.length, issues };
}

/** Only retain references surviving the standard parser (ignored aliases/options cannot upload). */
export function resourcesForQuestion(
  item: ParsedQuestion,
  candidates: Set<string>,
  prepared: Awaited<ReturnType<typeof prepareImportResources>>,
): Set<string> {
  const urls = new Set<string>();
  const forLint = (url: string) => url.replace(/^http:\/\//, 'https://');
  for (const text of [item.stem, item.explanation, ...item.answer, ...item.options.flatMap((option) => [option.description, option.explanation])]) {
    // Local HTTP URLs are still uploaded; HTTPS-only rendering is a separate concern.
    let inspect = text;
    for (const resource of prepared.resources.values()) {
      if (resource.url.startsWith('http://')) inspect = inspect.split(resource.url).join(forLint(resource.url));
    }
    for (const segment of parseRich(inspect)) if (segment.kind === 'image') {
      urls.add(segment.src);
      if (segment.thumb) urls.add(segment.thumb);
    }
  }
  return new Set([...candidates].filter((id) => {
    const resource = prepared.resources.get(id);
    return resource && urls.has(forLint(resource.url));
  }));
}

export async function uploadImportResources(
  bucket: R2Bucket | undefined,
  prepared: Awaited<ReturnType<typeof prepareImportResources>>,
  referenced: Set<string>,
  onUploaded: (count: number) => void = () => {},
): Promise<number> {
  if (!referenced.size) return 0;
  if (!bucket) throw new Error('media_unavailable');
  let uploaded = 0;
  const keys = new Set<string>();
  for (const id of referenced) {
    const image = prepared.resources.get(id)!;
    if (keys.has(image.key)) continue;
    keys.add(image.key);
    if (await bucket.head(image.key)) continue;
    await bucket.put(image.key, image.bytes, { httpMetadata: { contentType: image.mime } });
    uploaded++;
    onUploaded(uploaded);
  }
  return uploaded;
}
