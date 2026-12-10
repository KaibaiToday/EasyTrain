# 题面公式渲染方案（提案）

> 状态：**提案，未实施**。与 [image-embed-options.md](image-embed-options.md) 共用同一条渲染链路
> （解析 → 分段 → 组件），所以两篇要一起看、一起定语法。
>
> 目标：题干、选项、解析里能写公式，行内与独立成行两种；渲染要跟得上中文正文的排版，
> 且不把首包体积和 Android 旧 WebView 拖下水。

> **决策（2026-11-09）：采用方案 B（Temml → MathML，懒加载）。**
> 出题人怎么写、导入怎么转义、编辑器怎么帮、审稿怎么查，见
> [math-authoring-guide.md](math-authoring-guide.md)。本文保留五条路线的对比与取舍记录。
> **实施情况（2026-11-09）**：方案 B 已落地（`shared/src/rich.ts` + `web/src/components/RichText.svelte` +
> `web/src/lib/math.ts`），实测 `math-*.js` **58.9 KB gzip**；§6 的预算改造已完成。
> **§7 的旧 WebView 降级不做**：只支持 Chrome 109+ / Safari 14.1+ / Firefox，老设备显示 TeX 源码。

## 0. 先说结论

按「公式题占比」分三档，不要一上来就引引擎：

| 场景 | 选择 | 客户端成本 |
| --- | --- | --- |
| 公式题 < 10%，只有零星几道 | **A 公式即图片**（复用图片 token，出题人自己渲染好） | 0 |
| 公式题 10%–60%，要能搜索/缩放/暗色自适应 | **B Temml → MathML**（懒加载） | 55.0 KB gzip，零字体零 CSS |
| 公式是主力，要跨端像素一致、要打印/截图对答案 | **C KaTeX 懒加载** | 76.5 KB gzip + CSS 5.7 KB + 字体 80–100 KB |

**推荐 B 作为主线**：它是这个项目里唯一「体积小于一个普通分包预算的 1.5 倍、且不需要额外字体请求」的方案，
MathML 还自带语义（屏幕阅读器、复制粘贴都能用），暗色主题靠 `currentColor` 自动跟随，不用改任何令牌。

**C 作为保真兜底**：KaTeX 的输出在所有浏览器上是同一张脸，适合「老师截图发群里」「打印成 PDF」这类要求。
代价是首屏多 1 个 CSS + 5–8 个字体请求。

**D/E（写入时预渲染）只在「客户端零 JS」是硬要求时才选**，因为它和这个项目已经定下的
「文本原样存储、导出天然保真」直接冲突（详见 §2.4）。

## 1. 现状约束（事实来自代码，不是推测）

| # | 代码事实 | 对方案的影响 |
| --- | --- | --- |
| 1 | 产物体积：入口 62.4 KB raw / **23.8 KB gzip**，最大路由分包 5.5–5.6 KB gzip；预算 `bench/size.ts:14-15` 为入口 120 KB、分包 40 KB | 入口还有 96 KB 余量，但**分包只有 40 KB**：55 KB 的 Temml 和 76 KB 的 KaTeX 都超，必须给第三方懒加载块单列预算（§6） |
| 2 | 全仓目前 **0 处 `{@html}`**（`grep` 无结果），题面全是转义插值 | KaTeX 会引入第一处 HTML 注入，要么接受并限定来源，要么用 DOM API 挂载规避（§5.3） |
| 3 | 题面是纯文本：`questions.stem` / `payload.options[].description` / `payload.options[].explanation` / `questions.explanation` | 公式源码可以原样存，无需迁移；但列表/预览处要「plain 化」 |
| 4 | `.question-stem { white-space: pre-line }`（`web/src/styles/app.css:1237`） | 行内公式必须留在文本流里，不能把整段拆成块级元素，否则换行语义会变 |
| 5 | `web/package.json` 依赖只有 `@easytrain/shared` | 引引擎是「第一个运行时依赖」，要单独评估离线与缓存 |
| 6 | `mobile/android/variables.gradle:2` `minSdkVersion = 23`（Android 6） | 设备可能带着 Chrome < 109 的 WebView，**MathML 会退化成纯文本**，必须有探测与降级（§7） |
| 7 | 导入归一化 `text()` 只做 `String(v).trim()`（`worker/src/domain/questionFile.ts:105`） | `$…$` 与 `[!math:…]` 都能无损穿过导入；CSV 单元格已处理逗号/引号/换行（`admin.ts:283`） |
| 8 | 搜索走 `stem LIKE` | 公式源码会进入搜索匹配（搜 `frac` 能命中），影响很小 |
| 9 | 令牌层没有数学字体，系统字体栈是 `-apple-system / PingFang SC / Microsoft YaHei` | MathML 的排版质量取决于系统数学字体；中文与公式混排必须用 `\text{}` |
| 10 | 无 Playwright、无截图基线（`docs/ui-ux-audit.md` 靠人眼复核） | 公式是「一眼能看出错」的东西，但没有自动回归，只能列人工检查清单（§9） |
| 11 | `web/index.html:5` viewport 未禁用缩放 | 公式太小可以直接双指放大，不必自己做缩放控件 |

## 2. 五条路线

按「渲染发生在哪」排序：不渲染（图片）→ 客户端渲染 → 写入时渲染。

### 方案 A：公式即图片（零依赖）

- **做法**：出题人在外部（LaTeXiT / MathJax 在线 / Word 公式导出 SVG）把公式渲染成 SVG 或 PNG，
  用图片方案的 token 贴进来：`[!image:https://img.example.com/q/1024/eq1.svg|求根公式]`。
- **改动面**：**零**。图片方案落地后自动支持。
- **优点**：没有解析、没有依赖、没有兼容性风险；SVG 在 Retina 上也清晰；断网照样显示（图片已缓存）。
- **代价**：公式不可搜索、不可复制、不可选中；字号不跟随正文（`em` 无法继承）；暗色主题下深色 PNG 会糊；
  作者多一道手工工序；同一公式在不同题里重复上传。
- **适合**：公式是点缀，或者「这套题库就 20 道物理题带公式」。

### 方案 B：Temml → MathML（推荐主线）

- **做法**：`temml.renderToString(tex)` 产出 MathML 字符串，插进 DOM 交给浏览器排版；
  `prefers-color-scheme` / `[data-theme]` 下自动跟随 `currentColor`，不需要任何配色代码。
- **体积**：190.7 KB raw / **55.0 KB gzip**，0 依赖，无 CSS、无字体（浏览器用系统数学字体，Windows 走 Cambria Math，
  Android 走 Noto Sans Math）。
- **改动面**：`shared/src/rich.ts` 解析 + `web/src/components/QuestionText.svelte` 渲染 + 懒加载封装；后端零改动。
- **优点**：体积只有 KaTeX 的 72%，且**没有第二次网络请求**（KaTeX 首公式要拉 CSS + 5–8 个字体文件）；
  MathML 是语义标记，复制出来是可读文本，屏幕阅读器能念；官方 0 依赖，长期维护面小。
- **代价**：排版由浏览器决定，Chrome / Safari / Firefox 三家的行距与分数线粗细略有差异；
  Android WebView < 109 完全不认 MathML（§7）。
- **适合**：屏幕上看题为主，接受「三端略有差异」。

### 方案 C：KaTeX 懒加载（保真兜底）

- **做法**：`await import('katex')` 后 `katex.render(tex, node, { throwOnError:false, displayMode })`，
  样式 `import 'katex/dist/katex.min.css'`（Vite 会把 `fonts/*.woff2` 一起 emit 成静态资源）。
- **体积**：262.6 KB raw / **76.5 KB gzip**；CSS 23.3 KB（gzip ≈5.7 KB）；字体按需下载，
  常见公式命中 Main-Regular / Math-Italic / Size1–4 / AMS 约 5–8 个文件、**≈80–100 KB**。
- **改动面**：同 B，只换渲染函数；额外要处理字体资源与 `bench/size.ts` 的 CSS 统计（现在只统计 JS）。
- **优点**：**跨端像素级一致**，是事实标准；`htmlAndMathml` 输出自带 MathML 注解，可访问性不输 B；
  中文用 `\text{…}` 正常；打印、截图、PDF 都稳。
- **代价**：首公式有「CSS + 字体」瀑布，弱网下会看到公式先变形再归位；需要在 APK 内自托管（不能挂 CDN，
  否则离线壳里公式全空）；KaTeX 官方包不可 tree-shake，76.5 KB 是硬成本。
- **适合**：公式题是主力，或者有打印/截图需求。

### 方案 D：写入时预渲染，客户端零 JS

三种引擎都可以放在 Worker 里跑，把结果存下来：

| 预渲染产物 | 入口 | 客户端成本 | 备注 |
| --- | --- | --- | --- |
| MathML 字符串 | Temml | 0 | 仍需处理旧 WebView 不支持 |
| HTML + CSS 类 | KaTeX `renderToString` | 0 JS，但要带 KaTeX CSS + 字体 | 字体问题没消失，只是从 JS 换成 CSS |
| 内联 SVG | MathJax `tex2svg` | 0 | 矢量、无字体、可 `currentColor`；Worker 包体最大 |

- **改动面**：`payload` 加派生字段（如 `math: [{tex, html}]`）、三条写路径（新增/编辑/导入）同步重建、
  导出仍用原文；Worker 包体 +190 KB（Temml）或 +260 KB（KaTeX）或 +1 MB 量级（MathJax）。
- **优点**：客户端零成本，老设备也能看（SVG 方案）；公式只算一次。
- **代价**：**双真相**——原文与渲染结果必须永远同步，编辑时漏重建就会出现「文本改了、公式还是旧的」；
  改主题色/字号要重算；导入别人的题库时若原文没有公式，派生字段为空还得回退。
- **适合**：确定「公式很多、设备很旧、客户端一点 JS 都不想加」。本项目不建议作为起点。

### 方案 E：自写 LaTeX 子集（不推荐）

- **做法**：自己解析 `\frac{}{}`、`^{}`、`_{}`、`\sqrt{}`、希腊字母、常用符号，输出 HTML 或 Unicode。
- **体积**：2–4 KB。
- **代价**：真实试卷的公式很快会用到矩阵、分段函数、积分上下限、化学式、箭头对齐；
  每加一个语法就是一次手写排版，永远追不上 KaTeX，而且排版细节（分数线位置、上下标间距）自己调不准。
- **适合**：明确只用 10 个以内符号的固定题库。否则是技术债。

### 不推荐：MathJax 客户端 / MathLive

- MathJax `tex-svg` 是 1 MB 量级的完整包，比 KaTeX 大一个数量级，且它的模块化加载在 Vite 下不好裁；
- MathLive 是**编辑器**（WYSIWYG 输入），300 KB+，只在「要给出题人做公式输入面板」时才考虑，
  和阅读端渲染是两件事。

## 3. 体积实测

数据来源：bundlephobia API（JS，2026-11-09 实测）与本仓库构建产物；字体为按需估算，未在 CI 里统计。

| 方案 | JS gzip | CSS | 字体 | 首次公式额外请求 |
| --- | --- | --- | --- | --- |
| A 图片 | 0 | 0 | 0 | 1 张图（可缩略图） |
| B Temml 0.10.24 | **55.0 KB** | 0 | 0 | 0 |
| C KaTeX 0.16.11 | **76.5 KB** | 23.3 KB（≈5.7 KB gzip） | ≈80–100 KB | 1 CSS + 5–8 字体 |
| D 预渲染 | 0 | 0（MathML）/ 5.7 KB（KaTeX） | 0 / 同上 | 0 |
| E 自写 | 2–4 KB | 0 | 0 | 0 |
| 现状入口（对照） | 23.8 KB | 13.3 KB | 0 | — |

## 4. 与图片方案合并成一条链路

两个特性共用一个解析器、一个组件、一套 plain 化规则，**不要各写一套**。

### 4.1 分段类型

```ts
// shared/src/rich.ts（把原计划的 media.ts 升级）
export type RichSegment =
  | { kind: 'text'; text: string }
  | { kind: 'image'; src: string; alt: string; thumb: string }
  | { kind: 'math'; tex: string; display: boolean };

export function parseRich(text: string): RichSegment[];      // 非法 token 原样留在 text 段
export function plainRich(text: string): string;             // 列表/搜索/截断用
```

`plainRich` 的占位策略：图片 → `［图］`，行内公式 → 原 `$…$` 源码（保留可搜索性），
块级公式 → `［式］`。这样 `admin.ts:441` 的 42 字截断不会截出半截 URL。

### 4.2 语法

| 写法 | 含义 | 备注 |
| --- | --- | --- |
| `$E=mc^2$` | 行内公式 | 起始 `$` 后不能是空白、结束 `$` 前不能是空白（避让「$5 到 $10」这类货币写法） |
| `$$\int_0^1 x\,dx$$` | 独立成行的块级公式 | 允许跨行；渲染为居中块，上下各留 `--space-3` |
| `\$` | 字面美元符 | 唯一必须转义的字符 |
| `[!math:…]`（可选别名） | 块级公式 | 和 `[!image:…]` 同一族，给「不想数 `$$`」的作者用 |

**为什么选 `$…$` 而不是 `[!math:…]`**：作者已经会 LaTeX，`$` 是肌肉记忆；而且 `|` 在图片 token 里是分隔符，
公式里出现 `|x|`（绝对值）会和分隔符打架，`$` 没这个问题。

**与图片 token 的边界**：`[!image:…|alt]` 的 alt 段**不解析公式**（alt 就是纯文本），
避免「图注里的 `$` 把后面整段吃掉」。

### 4.3 组件树

```svelte
<!-- 唯一入口，15 处替换全部指向它 -->
<QuestionText text={current.stem} kind="stem" />

<!-- 内部：文本段保持 pre-line；数学段按 kind 渲染 -->
<span class="rich-text" style="white-space: pre-line">
  {#each segments as seg}
    {#if seg.kind === 'text'}<span>{seg.text}</span>
    {:else if seg.kind === 'math'}<MathNode tex={seg.tex} display={seg.display} />
    {:else if seg.kind === 'image'}<MediaThumb ... />
    {/if}
  {/each}
</span>
```

行内公式必须留在 `<span>` 里，不能提升成 `<div>`，否则 `pre-line` 的换行会被打断（约束 #4）。

## 5. 加载、渲染与缓存

### 5.1 何时加载引擎

```ts
// web/src/lib/math.ts
let engine: Promise<MathEngine> | null = null;

export function hasMath(segments: RichSegment[]) {
  return segments.some((s) => s.kind === 'math');
}

export function loadEngine() {
  engine ??= import('temml').then((m) => ({ render: (tex, d) => m.default.renderToString(tex, { displayMode: d }) }));
  return engine;
}
```

- 只有 `hasMath()` 为真才 `loadEngine()`，登录页、题库列表、概览永远不会下载它；
- 一个 `Promise` 单例，同一页面里多题共享，不会重复请求；
- 路由级不做预取：练习页首题渲染时再拉，55 KB 在 4G 下约 100–200 ms，配 §5.3 的占位不会跳版。

### 5.2 渲染缓存

- 模块级 `Map<string, string>`，key = `display + '\u0000' + tex`，上限 500 条（LRU 用 `Map` 的插入序即可）；
- 切题回看、考试答题卡来回翻时命中率很高；
- 不落 `sessionStorage`：公式字符串小、重算只要 0.2–0.5 ms，存下来反而多一次序列化。

### 5.3 首帧占位（避免版式跳动）

- 引擎 ready 前，公式位置先渲染**等宽字体的源码**（`font-family: ui-monospace`，`--text-caption` 字号，
  `--text-tertiary` 色），宽度用 `ch` 粗估；
- 渲染完成后整块 `opacity 0 → 1`（120 ms，`prefers-reduced-motion` 下 1 ms），不做高度动画；
- 块级公式给 `min-height: 3.2em` 预留，行内公式不预留（预留反而制造空白）；
- **绝不**先渲染空 div 再撑开：那会让「下一题」按钮在公式加载后往下跳，做题页最忌讳这个。

### 5.4 与 KaTeX 的差异

KaTeX 用 DOM API 挂载可以完全避开 `{@html}`：

```ts
const host = document.createElement('span');
katex.render(tex, host, { throwOnError: false, displayMode, strict: 'ignore' });
container.replaceChildren(host);   // 由 KaTeX 自己写节点，项目里仍然没有 {@html}
```

Temml 返回字符串，只能 `{@html}` 或 `DOMParser` + `importNode`。二选一写在实现约定里，
建议统一走「解析成节点再插入」，保持「题面内容永远不进 HTML 字符串」这条不变式。

## 6. 预算与 CI

现在 `bench/size.ts` 对所有非入口 chunk 一律卡 40 KB（第 46 行），55 KB 的 Temml 会直接 FAIL。
两条改法，选一条：

**改法 1（推荐）：给第三方懒加载块单列预算**

```ts
const VENDOR_BUDGET: Record<string, number> = {
  'math-': 96 * 1024,   // Temml 55 KB / KaTeX 76.5 KB，留 25% 余量
};
const budgetFor = (name: string, isInitial: boolean) => {
  if (isInitial) return INITIAL_BUDGET;
  for (const [prefix, kb] of Object.entries(VENDOR_BUDGET)) if (name.startsWith(prefix)) return kb;
  return CHUNK_BUDGET;
};
```

配合 `vite.config.ts` 的 `manualChunks` 把引擎固定成 `math-*`，避免它被并进 `Practice-*.js` 把路由包顶爆。

**改法 2：卡「总 JS 预算」**——入口 120 KB + 全部 chunk 合计 ≤ 260 KB。更宽松，但失去了「单页不超标」的约束，不推荐。

另外建议加一条**非 CI 的验收指标**：4G 模拟下「首题公式可见时间」≤ 300 ms（DevTools 手动测，写进 PR 检查清单）。

## 7. 兼容与降级

> **本项目不要求适配 Chrome < 109**（用户 2026-11-09 确认）：下表仅作事实记录，不再做探测与降级。

| 环境 | MathML（B/D） | KaTeX（C） |
| --- | --- | --- |
| Chrome / Edge 109+ | ✅ | ✅ |
| Safari 14.1+（含 iOS） | ✅ | ✅ |
| Firefox | ✅ | ✅ |
| Android WebView 109+ | ✅ | ✅ |
| **Android WebView < 109** | ❌ 显示成一行纯文本 | ✅ |
| 桌面微信内置浏览器（Chromium 内核较新） | 多数 ✅ | ✅ |

`minSdkVersion = 23` 意味着装机里可能有 Android 6–8 的老设备，且国产 ROM 的 WebView 常年不更新，
所以 B 方案**必须**有降级路径，三选一：

1. **显示源码**（最省事）：探测失败时把 `$…$` 原样显示，作者/学生至少能看到 LaTeX；
2. **按需回退 KaTeX**（体验最好）：探测失败才 `import('katex')`，现代设备永远不会下载它，
   代价是两套引擎都要维护、都要测；
3. **只支持 C**：不赌 MathML，直接 KaTeX。

探测建议（不要只看 UA，UA 里的 Chrome 版本是 WebView 版本，只能当弱信号）：

```ts
// 离屏测一个分式：能排出「上下两行」才算真支持
function supportsMathML() {
  const box = document.createElement('div');
  box.style.cssText = 'position:absolute;visibility:hidden;font-size:16px';
  box.innerHTML = '<math><mfrac><mn>1</mn><mn>2</mn></mfrac></math>';
  document.body.append(box);
  const h = box.getBoundingClientRect().height;
  box.remove();
  return h > 20;     // 不支持时退化成单行文本，高度≈1 行
}
```

结果缓存到 `localStorage`，避免每次进做题页都测。

**中文混排**：公式里的中文必须写 `\text{匀速}`，否则会用数学斜体西文字体渲染成方块或怪字形。
建议在视觉规范里补一句，并在编辑页的示例题里给一个正确写法。

## 8. 安全

| 风险 | 说明 | 对策 |
| --- | --- | --- |
| HTML 注入 | KaTeX `trust:false`（默认）下 `\href`/`\url`/`\htmlClass` 全部禁用，输出由 KaTeX 自己转义 | 保持默认，不要为「公式里加链接」打开 `trust` |
| Temml 输出 | 只产 MathML 元素，不产 `<script>`/事件属性 | 插入前校验根节点是 `<math>`；用 `DOMParser` + `importNode` 而非直接 `innerHTML` |
| 死循环/超长公式 | `\def` 递归、几千层嵌套会卡住主线程 | 单条公式长度 ≤ 2000 字符、`maxExpand` 默认 1000、渲染加 `try/catch` 回退源码 |
| 公式炸弹 | 一道题 50 个块级公式 | 单题公式数 ≤ 30（超出按源码显示），列表页不渲染 |
| 复制粘贴 | MathML 复制出来是线性文本，KaTeX 会带 annotation | 可接受；若要「复制成 LaTeX」，给公式块加一个复制按钮 |

## 9. 分期与验收

| 期 | 范围 | 验收 |
| --- | --- | --- |
| **P1 渲染** | `shared/src/rich.ts`（含 `$…$` 分段）、`MathNode.svelte`、懒加载封装、15 处渲染点替换、样式 | 桌面 1280 / 手机 390：行内公式不破行高、块级居中、暗色主题颜色正确、`$5` 不被误判为公式；旧题（无 `$`）零变化；`npm run size` 仍绿 |
| **P2 编辑体验** ✅ | `Edit.svelte` 实时预览（复用同一组件）、「插入公式」按钮、导入静态自检（`lintRich`，不引 Temml） | 作者写完立刻看到排版；导入 `$x_{1$`（花括号不成对）时预览给出告警但仍可导入 |
| **P3 兼容兜底** | MathML 探测 + 降级（源码或 KaTeX）、渲染缓存、公式块复制 | Android 8 模拟器（旧 WebView）里公式不显示成乱码；同一题来回翻 10 次无重复渲染 |

P1 和图片方案的 P1 是**同一批文件**，建议合并成一次改动：解析器一次写对，两个特性一起上。

## 10. 需要拍板的问题

1. **公式题占比**：现有题库里带公式的题有多少？低于 10% 就别引引擎，走方案 A。
2. **B 还是 C**：接受「三端排版略有差异」（B，55 KB），还是要求「完全一致 + 要打印」（C，76.5 KB + 字体）？
3. **语法**：`$…$` / `$$…$$`（推荐），还是沿用 `[!math:…]` 保持 token 家族统一？
4. **旧 WebView 兜底**：显示源码、按需回退 KaTeX，还是干脆只做 C？
5. **`{@html}`**：允许项目里出现第一处，还是一律走 `DOMParser` / DOM API（推荐后者，保持不变式）。
6. **导入校验**：要不要在导入时就报「公式语法错误」？——**已决**：只在导入端做静态写法检查（花括号 / `\left\right` /
   `\begin\end` / 定界符），不把 Temml 打进 Worker；语义错误留给编辑页预览。
7. **编辑输入**：只给 textarea + 预览，还是要一个符号面板（分数/根号/上下标按钮）？后者是纯 UI 活，不影响渲染选型。
