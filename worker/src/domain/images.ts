import { HTTPException } from 'hono/http-exception';

export const MAX_BYTES = 5 * 1024 * 1024;
export const MAX_BASE64 = 4 * Math.ceil(MAX_BYTES / 3);
// Bound the JSON envelope as well as the decoded file, before allocating its text.
const MAX_BODY = MAX_BASE64 + 64 * 1024;
export const TYPES = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'image/avif': 'avif',
} as const;
export async function readBoundedJson(request: Request, limit = MAX_BODY, error = 'image_too_large'): Promise<unknown> {
  const length = Number(request.headers.get('content-length'));
  if (length > limit) throw new HTTPException(413, { message: error });
  const reader = request.body?.getReader();
  if (!reader) return null;
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) {
        await reader.cancel();
        throw new HTTPException(413, { message: error });
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  try {
    return JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    return null;
  }
}

function hasSignature(bytes: Uint8Array, type: keyof typeof TYPES): boolean {
  const starts = (...signature: number[]) => signature.every((byte, index) => bytes[index] === byte);
  const text = (offset: number, size: number) => String.fromCharCode(...bytes.subarray(offset, offset + size));
  switch (type) {
    case 'image/png': return starts(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a);
    case 'image/jpeg': return starts(0xff, 0xd8, 0xff);
    case 'image/gif': return text(0, 6) === 'GIF87a' || text(0, 6) === 'GIF89a';
    case 'image/webp': return bytes.length >= 12 && text(0, 4) === 'RIFF' && text(8, 4) === 'WEBP';
    case 'image/avif': {
      if (bytes.length < 16 || text(4, 4) !== 'ftyp') return false;
      const size = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(0);
      if (size < 16 || size > bytes.length || size % 4 !== 0) return false;
      if (['avif', 'avis'].includes(text(8, 4))) return true;
      // Bytes 12..15 are the minor version, not a compatible brand.
      for (let offset = 16; offset < size; offset += 4) {
        if (['avif', 'avis'].includes(text(offset, 4))) return true;
      }
      return false;
    }
  }
}


export function decodeImage(type: unknown, data: unknown) {
  if (typeof type !== 'string' || !Object.hasOwn(TYPES, type)) {
    throw new HTTPException(415, { message: 'unsupported_media_type' });
  }
  if (typeof data !== 'string' || !data.length) throw new HTTPException(400, { message: 'invalid_base64' });
  if (data.length > MAX_BASE64) throw new HTTPException(413, { message: 'image_too_large' });
  // Plain, canonical base64 only: reject data URLs, whitespace, and partial input.
  if (data.length % 4 !== 0 || /[^A-Za-z0-9+/=]/.test(data) || !/^[A-Za-z0-9+/]*={0,2}$/.test(data)) {
    throw new HTTPException(400, { message: 'invalid_base64' });
  }
  let decoded: string;
  try {
    decoded = atob(data);
    if (btoa(decoded) !== data) throw new HTTPException(400, { message: 'invalid_base64' });
  } catch {
    throw new HTTPException(400, { message: 'invalid_base64' });
  }
  if (decoded.length > MAX_BYTES) throw new HTTPException(413, { message: 'image_too_large' });
  const bytes = Uint8Array.from(decoded, (char) => char.charCodeAt(0));
  const mime = type as keyof typeof TYPES;
  if (!hasSignature(bytes, mime)) throw new HTTPException(400, { message: 'invalid_image' });

  return { bytes, mime, ext: TYPES[mime] };
}
