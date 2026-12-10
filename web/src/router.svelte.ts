import type { Component } from 'svelte';
import { begin, end } from './lib/progress.svelte';

type View = { default: Component };
export type RouteDef = { pattern: RegExp; keys: string[]; load: () => Promise<View> };

const routes: RouteDef[] = [
  { pattern: /^\/$/, keys: [], load: () => import('./routes/Dashboard.svelte') },
  { pattern: /^\/login\/?$/, keys: [], load: () => import('./routes/Login.svelte') },
  { pattern: /^\/register\/?$/, keys: [], load: () => import('./routes/Register.svelte') },
  { pattern: /^\/questions\/?$/, keys: [], load: () => import('./routes/Questions.svelte') },
  { pattern: /^\/favorites\/?$/, keys: [], load: () => import('./routes/Questions.svelte') },
  { pattern: /^\/wrong\/?$/, keys: [], load: () => import('./routes/Questions.svelte') },
  { pattern: /^\/modes\/?$/, keys: [], load: () => import('./routes/Modes.svelte') },
  { pattern: /^\/redeem\/?$/, keys: [], load: () => import('./routes/Redeem.svelte') },
  { pattern: /^\/practice\/([a-z]+)\/?([0-9]*)\/?$/, keys: ['mode', 'qid'], load: () => import('./routes/Practice.svelte') },
  { pattern: /^\/exam\/?$/, keys: [], load: () => import('./routes/Exam.svelte') },
  { pattern: /^\/exam\/([0-9]+)\/?$/, keys: ['id'], load: () => import('./routes/Exam.svelte') },
  { pattern: /^\/history\/?$/, keys: [], load: () => import('./routes/History.svelte') },
  { pattern: /^\/history\/([0-9]+)\/?$/, keys: ['id'], load: () => import('./routes/Archive.svelte') },
  { pattern: /^\/supervision\/?$/, keys: [], load: () => import('./routes/Supervision.svelte') },
  { pattern: /^\/learners\/([0-9]+)\/?$/, keys: ['id'], load: () => import('./routes/Learner.svelte') },
  { pattern: /^\/admin\/users\/?$/, keys: [], load: () => import('./routes/AdminUsers.svelte') },
  { pattern: /^\/admin\/invite-codes\/?$/, keys: [], load: () => import('./routes/AdminInviteCodes.svelte') },
  { pattern: /^\/admin\/feedback\/?$/, keys: [], load: () => import('./routes/AdminFeedback.svelte') },
  { pattern: /^\/admin\/import\/?$/, keys: [], load: () => import('./routes/Import.svelte') },
  { pattern: /^\/admin\/new\/?$/, keys: [], load: () => import('./routes/Edit.svelte') },
  { pattern: /^\/admin\/edit\/([0-9]+)\/?$/, keys: ['id'], load: () => import('./routes/Edit.svelte') },
];

export const router = $state({
  path: typeof location === 'undefined' ? '/' : location.pathname,
  /** 查询串（含 ?），页面用它读取 module / type 等筛选参数。 */
  search: typeof location === 'undefined' ? '' : location.search,
  params: {} as Record<string, string>,
  view: null as Component | null,
  /** 每次成功换页递增；页面组件按它做 key，同组件的路由切换（/exam → /exam/:id、/questions → /wrong）也会重新挂载加载。 */
  routeId: 0,
  loading: false,
});

/** 把 "/practice/random?module=x" 拆成路径与查询串，路由只匹配路径部分。 */
function splitPath(path: string): { pathname: string; search: string } {
  const index = path.indexOf('?');
  if (index < 0) return { pathname: path, search: '' };
  return { pathname: path.slice(0, index), search: path.slice(index) };
}

/** 导航代次：慢的旧 resolve 完成时不得覆盖更新的视图（乱序防护）。 */
let resolveSeq = 0;

async function resolve(path: string): Promise<void> {
  const seq = ++resolveSeq;
  const route = routes.find((item) => item.pattern.test(path));
  const match = route ? (route.pattern.exec(path) as RegExpExecArray) : null;
  router.params = {};
  route?.keys.forEach((key, index) => {
    const value = match?.[index + 1];
    if (value) router.params[key] = value;
  });
  router.loading = true;
  begin();
  try {
    const view = route ? (await route.load()).default : (await import('./routes/NotFound.svelte')).default;
    if (seq === resolveSeq) {
      router.view = view;
      // view 与 routeId 同一批更新：新分包就绪才换页，避免旧组件先在新路径上空挂一次
      router.routeId += 1;
    }
  } catch (error) {
    console.error('route load failed', error);
    const fallback = (await import('./routes/NotFound.svelte')).default;
    if (seq === resolveSeq) {
      router.view = fallback;
      router.routeId += 1;
    }
  } finally {
    // begin/end 必须成对（进度条是计数器）；loading 只由最新一次 resolve 收尾
    end();
    if (seq === resolveSeq) router.loading = false;
  }
}

export async function navigate(path: string, replace = false): Promise<void> {
  const { pathname, search } = splitPath(path);
  if (pathname === router.path && search === router.search) return;
  if (replace) history.replaceState({}, '', pathname + search);
  else history.pushState({}, '', pathname + search);
  router.path = pathname;
  router.search = search;
  window.scrollTo({ top: 0 });
  await resolve(pathname);
}

/** 空闲时预取常用路由分包，减少点开瞬间的白屏。 */
function prefetchChunks(): void {
  const idle = 'requestIdleCallback' in window
    ? window.requestIdleCallback.bind(window)
    : (callback: () => void) => setTimeout(callback, 300);
  idle(() => {
    void import('./routes/Dashboard.svelte');
    void import('./routes/Questions.svelte');
    void import('./routes/Practice.svelte');
    void import('./routes/Modes.svelte');
    void import('./routes/History.svelte');
    void import('./routes/Exam.svelte');
    void import('./routes/Archive.svelte');
  });
}

export function startRouter(): void {
  window.addEventListener('popstate', () => {
    // MediaViewer uses one temporary history entry for Android back. Returning to
    // the same route must only close the overlay, not remount and refresh the page.
    if (location.pathname === router.path && location.search === router.search) return;
    router.path = location.pathname;
    router.search = location.search;
    void resolve(router.path);
  });
  // onMount 里的重定向可能已经 resolve 过当前路径，别再挂载一次
  if (router.view) prefetchChunks();
  else void resolve(router.path).then(prefetchChunks);
}