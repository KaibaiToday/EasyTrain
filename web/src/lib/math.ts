/**
 * 公式排版：Temml → MathML，只在题面真的出现 `$…$` 时才加载。
 *
 * 三条约定：
 *   1. 单例动态 import，题目之间共享同一个 Promise，不会重复下载；
 *   2. 按「display + tex」缓存 HTML 字符串（上限 500），翻题回看不重排；
 *   3. 渲染失败回退显示 TeX 源码并标红，绝不白屏。
 */
import type { Options } from 'temml';

const OPTIONS: Options = {
  throwOnError: false,
  errorColor: '#c0392b', // = --danger-600
  trust: false, // 禁掉 \includegraphics / \style 之类
  strict: false,
  annotate: false, // true 会带 <annotation> 便于复制 TeX，但 DOM 体积 +30%
  maxSize: [20, 200], // 防止 \rule{500em} 撑爆版面
  maxExpand: 1000,
};

const CACHE_LIMIT = 500;
const cache = new Map<string, string>();
let loader: Promise<typeof import('temml')> | null = null;

export function loadMathEngine(): Promise<typeof import('temml')> {
  loader ??= import('temml');
  return loader;
}

function remember(key: string, markup: string): void {
  if (cache.size >= CACHE_LIMIT) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  cache.set(key, markup);
}

export async function mathMarkup(tex: string, display: boolean): Promise<string> {
  const key = (display ? 'd:' : 'i:') + tex;
  const hit = cache.get(key);
  if (hit !== undefined) return hit;
  const engine = await loadMathEngine();
  // 注意：类型声明里有具名导出，但 ESM 运行时只有 default，这里必须走 default。
  const markup = engine.default.renderToString(tex, { ...OPTIONS, displayMode: display });
  // throwOnError: false 时 Temml 不抛，而是输出 <span class="temml-error">源码 + 英文 ParseError</span>，
  // 在题面上会变成三行红色堆栈。这里识别出来按失败处理，回退成「源码 + is-error」。
  if (markup.includes('temml-error') || !markup.includes('<math')) {
    throw new Error('tex 语法错误：' + tex.slice(0, 40));
  }
  remember(key, markup);
  return markup;
}

/**
 * MathML 字符串 → 节点。用 DOMParser 而不是 innerHTML：
 * 题面内容永远不进项目的 HTML 字符串，XSS 面保持在「图片地址填错」这一级。
 */
export function parseMath(markup: string): Element | null {
  const doc = new DOMParser().parseFromString(markup, 'text/html');
  const node = doc.body.firstElementChild;
  return node ? (document.importNode(node, true) as Element) : null;
}

/** 把公式画进容器；`alive()` 由调用方提供，用来在组件卸载后放弃写入。 */
export async function paintMath(
  target: HTMLElement,
  tex: string,
  display: boolean,
  alive: () => boolean,
): Promise<void> {
  target.textContent = tex;
  target.classList.remove('is-error', 'is-ready');

  let markup: string;
  try {
    markup = await mathMarkup(tex, display);
  } catch {
    if (alive()) {
      // 保留源码（target.textContent 已写入），并给出可发现的说明；英文 ParseError 不展示
      target.classList.add('is-error');
      target.title = '公式无法渲染，已显示原文';
    }
    return;
  }
  if (!alive()) return;

  const node = parseMath(markup);
  if (!node) {
    target.classList.add('is-error');
    target.title = '公式无法渲染，已显示原文';
    return;
  }
  target.replaceChildren(node);
  target.classList.add('is-ready');
}
