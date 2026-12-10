import type { SessionUser } from '@easytrain/shared';
import { api } from './api';

const CACHE_KEY = 'em_user';

function cachedUser(): SessionUser | null {
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    return raw ? (JSON.parse(raw) as SessionUser) : null;
  } catch {
    return null;
  }
}

export const session = $state<{ user: SessionUser | null; checked: boolean }>({
  user: cachedUser(),
  checked: false,
});

function persist(user: SessionUser | null): void {
  try {
    if (user) localStorage.setItem(CACHE_KEY, JSON.stringify(user));
    else localStorage.removeItem(CACHE_KEY);
  } catch {
    /* 隐私模式忽略 */
  }
}

export function setUser(user: SessionUser | null): void {
  session.user = user;
  session.checked = true;
  persist(user);
}

export async function ensureSession(): Promise<void> {
  if (session.checked) return;
  try {
    const data = await api<{ ok: true; user: SessionUser | null }>('/api/auth/me');
    setUser(data.user);
  } catch {
    // 网络失败时保留本地缓存，避免闪成"未登录"
    session.checked = true;
  }
}
