/** Capacitor WebView 的本地 origin：需要跨域 + 跨站 Cookie。 */
export const APP_ORIGINS = ['https://localhost', 'capacitor://localhost', 'http://localhost'];

export function isAppOrigin(origin: string | undefined | null): boolean {
  return !!origin && APP_ORIGINS.includes(origin);
}

/** 本地开发端口（Vite 代理、wrangler dev）也算可信来源；浏览器不会为恶意站点伪造 localhost Origin。 */
const LOCAL_ORIGIN = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/;

/**
 * CSRF 来源校验（写请求用）：浏览器对跨站写请求必带 Origin 头，
 * 只要 Origin 存在就必须是 同源 / 应用壳 / 本地开发 之一；无 Origin 视为非浏览器客户端放行。
 */
export function isTrustedOrigin(origin: string | undefined | null, requestUrl: string): boolean {
  if (!origin) return true;
  if (isAppOrigin(origin)) return true;
  if (LOCAL_ORIGIN.test(origin)) return true;
  try {
    return origin === new URL(requestUrl).origin;
  } catch {
    return false;
  }
}
