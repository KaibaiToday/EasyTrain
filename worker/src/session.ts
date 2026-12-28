/**
 * 会话 Cookie：{ uid, role, exp } + HMAC-SHA256。
 * 热读接口直接用 Cookie 里的身份，不再每请求查 users（性能优先，见迁移方案 §2.5）。
 */
import type { SessionUser } from '@easytrain/shared';

export const COOKIE_NAME = 'et_session';
const MAX_AGE_SECONDS = 7 * 24 * 3600;
const encoder = new TextEncoder();

export type Session = { uid: number; role: SessionUser['role']; exp: number; v?: number };

function b64urlEncode(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function b64urlDecode(text: string): Uint8Array {
  const padded = text.replace(/-/g, '+').replace(/_/g, '/');
  const binary = atob(padded + '==='.slice((padded.length + 3) % 4));
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}

async function hmacKey(secret: string): Promise<CryptoKey> {
  return crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, [
    'sign',
    'verify',
  ]);
}

export async function signSession(session: Session, secret: string): Promise<string> {
  const payload = b64urlEncode(encoder.encode(JSON.stringify(session)));
  const signature = await crypto.subtle.sign('HMAC', await hmacKey(secret), encoder.encode(payload));
  return payload + '.' + b64urlEncode(new Uint8Array(signature));
}

export async function readSession(cookieHeader: string | undefined, secret: string): Promise<Session | null> {
  if (!cookieHeader) return null;
  const raw = cookieHeader
    .split(';')
    .map((part) => part.trim())
    .find((part) => part.startsWith(COOKIE_NAME + '='));
  if (!raw) return null;
  const value = raw.slice(COOKIE_NAME.length + 1);
  const dot = value.lastIndexOf('.');
  if (dot <= 0) return null;
  const payload = value.slice(0, dot);
  const signature = value.slice(dot + 1);
  let valid = false;
  try {
    valid = await crypto.subtle.verify('HMAC', await hmacKey(secret), b64urlDecode(signature), encoder.encode(payload));
  } catch {
    return null;
  }
  if (!valid) return null;
  try {
    const session = JSON.parse(new TextDecoder().decode(b64urlDecode(payload))) as Omit<Session, 'role'> & {
      role: Session['role'] | 'supervisor';
    };
    if (!session || typeof session.uid !== 'number' || session.exp < Date.now() / 1000) return null;
    const role = session.role === 'supervisor' ? 'learner' : session.role;
    if (role !== 'admin' && role !== 'maintainer' && role !== 'learner') return null;
    return { ...session, role };
  } catch {
    return null;
  }
}

export function sessionCookie(value: string, maxAge = MAX_AGE_SECONDS, crossSite = false): string {
  const sameSite = crossSite ? 'None; Secure' : 'Lax';
  return COOKIE_NAME + '=' + value + '; Path=/; HttpOnly; SameSite=' + sameSite + '; Max-Age=' + maxAge;
}

export function clearCookie(crossSite = false): string {
  const sameSite = crossSite ? 'None; Secure' : 'Lax';
  return COOKIE_NAME + '=; Path=/; HttpOnly; SameSite=' + sameSite + '; Max-Age=0';
}

export function newSession(user: SessionUser & { session_version?: number }): Session {
  return {
    uid: user.id,
    role: user.role,
    exp: Math.floor(Date.now() / 1000) + MAX_AGE_SECONDS,
    v: user.session_version ?? 0,
  };
}

export function secretOf(env: { SECRET_KEY?: string }): string {
  return env.SECRET_KEY ?? 'dev-secret-change-me';
}