import { begin, end } from './progress.svelte';

/** Capacitor 原生壳里页面从 https://localhost 加载，API 需要指向线上站点。 */
function nativeApiBase(): string {
  const cap = (globalThis as { Capacitor?: { isNativePlatform?: () => boolean; getPlatform?: () => string } }).Capacitor;
  const native = cap ? (typeof cap.isNativePlatform === 'function' ? cap.isNativePlatform() : cap.getPlatform?.() !== 'web') : false;
  if (!native) return '';
  const configured = (import.meta as { env?: Record<string, string | undefined> }).env?.VITE_API_BASE;
  return (configured ?? 'https://example.com').replace(/\/+$/, '');
}

export const API_BASE = nativeApiBase();

export function apiUrl(path: string): string {
  return path.startsWith('/api') ? API_BASE + path : path;
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    readonly retryAfter?: number,
  ) {
    super(code);
    this.name = 'ApiError';
  }
}

/** 统一的 JSON 请求：同源 Cookie、8s 超时、错误归一，并驱动顶部进度条。 */
export async function api<T>(path: string, init: RequestInit = {}, timeoutMs = 8000): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  begin();
  try {
    const response = await fetch(apiUrl(path), {
      credentials: API_BASE ? 'include' : 'same-origin',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      ...init,
      signal: controller.signal,
    });
    const data = (await response.json().catch(() => null)) as { error?: string } | null;
    if (!response.ok) {
      const retry = response.status === 429 ? response.headers.get('Retry-After') : null;
      const seconds = retry && /^\d+$/.test(retry) ? Number(retry) : 0;
      const retryAfter = Number.isSafeInteger(seconds) && seconds > 0 ? seconds : undefined;
      throw new ApiError(response.status, data?.error ?? 'http_' + response.status, retryAfter);
    }
    return data as T;
  } finally {
    clearTimeout(timer);
    end();
  }
}