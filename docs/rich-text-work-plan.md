# 富文本（图片 + 公式）落地工作计划

> 状态：**P0 / P1 / P2 / P3 已完成，P4 自动化部分完成（2026-11-09）**；
> 2026-11-09 补修练习页题干漏渲染（见 §3 第 16 行）并加静态守卫 `bench/rich-usage.ts`。上游决策见 [image-embed-options.md](image-embed-options.md)（方案 A）、
> [math-render-options.md](math-render-options.md)（方案 B）、[math-authoring-guide.md](math-authoring-guide.md)。
>
> 本文只回答：**先做什么、后做什么、每步改哪些文件、怎么算做完。**

## 0. 范围

**做**

- 题面支持 `[!image:url|alt|thumb]` 图片 token，缩略图 + 全屏查看；
- 题面支持 `$…$` 行内公式、`$$…$$` 块级公式，Temml → MathML，懒加载；
- 图片与公式共用一套解析器和渲染组件，16 处题面文本全部收敛；
- 出题人链路：编辑页实时预览 + 插入按钮、导入预览 plain 化、导入语法校验；
- 体积预算改造、Android 返回键处理。

**不做**（明确排除，避免范围蔓延）

- 图片上传、图床、R2 配置（出题人自管，应用只存 URL）；
- `payload.media` / `question_media` 表（方案 C/D，等有审核或批量换域名需求再说）；
- CSP 与图片域名白名单（治理决策，单独拍板）；
- 完整 markdown、`marked`/`DOMPurify`、MathLive 编辑器；
- Playwright e2e（仓库当前没有，本次仍靠人工清单）；
- **旧 WebView（Chrome < 109）适配**：明确不支持，该环境下公式显示 TeX 源码而不是 MathML。

## 0.1 实施进度（2026-11-09）

| 阶段 | 状态 | 落地内容 |
| --- | --- | --- |
| P0 基建 | ✅ 完成 | `shared/src/rich.ts`（解析 / plain / 插入 / 定界符归一）+ 35 条单测；`temml@0.14`；`manualChunks: math`；`bench/size.ts` 单列 96 KB 预算 |
| P1 渲染 | ✅ 完成 | `RichText` / `MediaThumb` / `MediaViewer` / `lib/math.ts`；**16 处**替换（原清单漏了练习页题干，已补）；`app.css` / `mobile.css` 样式 |
| P2 出题链路 | ✅ 完成 | 编辑页「插图 / 行内公式 / 块级公式」按钮 + 题干与解析实时预览 + 选项富文本预览 + `\[…\]`/`\(…\)` 粘贴归一；导入预览先 `plainRich` 再截断；导入静态自检 `lintRich()`（非致命 issue，见 T2.4）。**未做**：符号面板 |
| P3 兼容 | ◐ 部分 | 已做：返回键接管、焦点归还、失败兜底。**不做**：旧 WebView 探测与降级（用户明确不适配） |
| P4 验收 | ◐ 部分 | 自动化：`npm run check` 全绿（89 条测试 / 判题基准 / 体积 / **题面渲染守卫**）；练习页与编辑页版式用 CDP 在 390×844 实测缩略图、块级公式、全屏阅读器均正常。待做：真机与多端人工清单 |

实测：`math-*.js` 58.9 KB gzip（预算 96 KB），入口 23.9 KB（改动前 23.8 KB），其余分包最大 5.85 KB。

2026-11-09 版式修正（练习页实测发现）：块级公式容器原先只写 `overflow-x: auto`，按 CSS 规则另一轴会自动变成
`auto`；分式的墨迹溢出（35px 行盒装 43px 公式）于是冒出一条竖向滚动条。现改为上下留 `--space-2` 内边距吸收
墨迹溢出 + `overflow-y: hidden`，公式自身 `width: max-content; margin-inline: auto` 居中——窄公式居中、
宽公式横向滚动且左侧不会被裁。实测 `scrollHeight === clientHeight`。


## 1. 文件级交付物

### 新增

| 文件 | 作用 | 阶段 |
| --- | --- | --- |
| `shared/src/rich.ts` | 唯一解析点：`parseRich()`、`plainRich()`、`hasRich()`、`insertRich()`、`normalizeMathDelimiters()`、`lintRich()`（导入自检）、`RichSegment` 类型、上限与校验 | P0 / P2 |
| `web/src/components/RichText.svelte` | 唯一渲染入口，接收 `text` + `kind`，内部分段 | P1 |
> 视觉口径以 [rich-text-visual-spec.html](rich-text-visual-spec.html) 为准：本文说「做什么」，规范说「长什么样」。

| `web/src/components/MediaThumb.svelte` | 缩略图（根节点用 `<span>`，题干是 `<h2>` 不能放 `<figure>`）、缩略图 404 自动退回原图、原图也挂才显示占位、图注与图片共用居中轴、点击打开 | P1 |
| `web/src/components/MediaViewer.svelte` | 全屏 `<dialog>`、←/→ 切换、Esc/返回键、焦点归还 | P1 |
| `web/src/lib/math.ts` | Temml 懒加载单例、渲染缓存、失败回退 | P1 |
| `web/src/components/RichToolbar.svelte` | 编辑器插入工具条（插图 / 行内 / 块级），只发意图、不碰文本 | P2 |
| `worker/test/rich.test.ts` | 解析器单测（边界：货币、未闭合、转义、上限） | P0 |

> 公式不单独做 `MathNode.svelte`：它只有 20 行，放在 `RichText.svelte` 里少一个文件、少一层 props。

### 修改

| 文件 | 改动 | 阶段 |
| --- | --- | --- |
| `shared/src/index.ts` | `export * from './rich'` | P0 |
| `web/package.json` | 加 `temml` 依赖 | P0 |
| `web/vite.config.ts` | `manualChunks` 把 `temml` 固定成 `math-*` | P0 |
| `bench/size.ts` | 第三方懒加载块单列预算（`math-` 前缀 96 KB） | P0 |
| `web/src/routes/*.svelte`（8 个文件） | 15 处文本插值换成 `<RichText>`（清单见 §3） | P1 |
| `web/src/styles/app.css` | `.rich-*` / `.media-*` / `.math-*` 一组样式 | P1 |
| `web/src/styles/mobile.css` | ≤767 的缩略图尺寸、块级公式溢出处理 | P1 |
| `web/src/routes/Edit.svelte` | 题干 / 解析实时预览 + 插入工具条 + 选项富文本预览 + 粘贴归一 | P2 |
| `worker/src/routes/admin.ts:441` | 42 字截断前先 `plainRich()` | P2 |
| `worker/src/domain/questionFile.ts` | 导入时对题干 / 解析 / 每个选项跑 `lintRich()`，产出带字段名的非致命 issue | P2 |

**后端只碰两处**，且都不影响判题与鉴权：一个截断、一个校验。

## 2. 阶段划分

四个阶段都能独立合并，前一个不完成不影响后一个的**开发**（但上线要按顺序）。

### P0 · 基建（无 UI 变化，可先合并）

| 任务 | 内容 | 验收 |
| --- | --- | --- |
| T0.1 依赖与预算 | `npm i temml -w web`；`vite.config.ts` 加 `manualChunks: { math: ['temml'] }`；`bench/size.ts` 识别 `math-` 前缀并给 96 KB 预算 | `npm run build && npm run size` 通过；未引用公式时不出 `math-*` chunk |
| T0.2 解析器 | `shared/src/rich.ts`：`$…$`、`$$…$$`、`[!image:…]`、`\$` 转义、行内不跨行、结束 `$` 后不接数字、单题 12 图 / 30 公式 / 2000 字符上限 | 单测覆盖 12 个边界用例全绿 |
| T0.3 导出与类型 | `shared/src/index.ts` 导出；`npm run typecheck` 通过 | worker / web 两侧都能 import |

**为什么先做解析器**：它是图片与公式的公共地基，也是唯一能纯单测覆盖的部分。
解析规则一旦定错，后面 15 处替换全要返工。

### P1 · 只读渲染（核心，风险最高）

| 任务 | 内容 | 依赖 |
| --- | --- | --- |
| T1.1 `RichText.svelte` | 文本段保持 `pre-line`；图片段 → `MediaThumb`；公式段 → 懒加载 Temml 渲染 | T0.3 |
| T1.2 `MediaThumb` + `MediaViewer` | 缩略图尺寸、懒加载、失败占位；全屏 viewer：Esc、←/→、焦点归还、滚动锁、`history.pushState` 接管返回键 | T1.1（可并行做） |
| T1.3 `lib/math.ts` | 单例 `import('temml')`、`Map` 缓存上限 500、`throwOnError:false`、`errorColor:#c0392b`、`maxSize:[20,200]`；引擎异常回退源码 | T0.1 |
| T1.4 替换 16 处 | 见 §3，先做题页/考试页，再改列表类 | T1.1 T1.3 |
| T1.5 样式 | 缩略图桌面 160 / 手机 120 高；块级公式居中 + `overflow-x:auto`；`math{font-size:1.06em}`；暗色不额外处理 | T1.4 |

**验收**：旧题（无 token）像素级无变化；带图/带公式的题在 390×844 与 1280 下不抖动、不溢出。

### P2 · 出题人链路

| 任务 | 内容 | 依赖 |
| --- | --- | --- |
| T2.1 编辑页预览 | 题干/解析下方复用 `RichText`，选项内容含 token 时才显示预览；插入按钮生成 token；`\[…\]`→`$$` 粘贴归一 | P1 |
| T2.2 后端截断 | `admin.ts:441` 先 `plainRich(item.stem)` 再 `slice(0,42)`；列表里的 `［图］`/`［式］` 占位 | T0.2 |
| T2.3 导入预览 | 前端预览直接显示后端已 plain 化的文本，不再二次截断 | T2.2 |
| T2.4 导入校验 | `shared/src/rich.ts` 的 `lintRich()`：图片 token 合法性、`\[…\]`/`\(…\)` 定界符、花括号配对、`\left…\right`、`\begin…\end`；`parseQuestionFile()` 按题干 / 解析 / 每个选项逐条产出 `fatal:false` issue（带字段名与题号） | T0.2 |

T2.4 最终**没有**按原计划在 Worker 里跑 Temml（那会让包体 +190 KB）。改成纯静态自检：
只判「不用排版引擎也能判定」的写法错误，零依赖、包体几乎不变，结果作为**非致命提醒**进导入预览
（`Import.svelte` 的「需要留意」列表），不拦导入。真正的 TeX 语义错误仍只有编辑页预览能看见——
这是有意的取舍：导入端宁可放过，也不阻断作者。

### P3 · 兼容与硬化

| 任务 | 内容 | 验收 |
| --- | --- | --- |
| ~~T3.1 旧 WebView 降级~~ | **已取消**：用户明确不适配 Chrome < 109；该环境下公式按源码显示即可 | — |
| T3.2 返回键与焦点 | viewer 打开压 history、`popstate` 关闭；关闭后焦点回缩略图 | 壳里按返回只关图、不退页 |
| T3.3 失败兜底 | 图片 404 → 占位块（保留 alt + 原图链接）；公式渲染异常 → 源码；引擎加载失败 → 源码 | 断网、错链、坏语法三种场景都不白屏 |

### P4 · 验收与发布

- 跑 `npm run check`（typecheck + 89 条测试 + 判题基准 + 体积 + 题面渲染守卫）；
- 按 §4 清单人工过一遍；
- 先给管理员账号灰度：`RichText` 外挂一个开关（`localStorage` 或角色判断），确认版式后放开；
- 回滚方式：把 15 处 `<RichText>` 换回 `{stem}` 即可，数据层没有任何变更。

## 3. 需要替换的 16 处

| # | 文件:行 | 内容 | 备注 |
| --- | --- | --- | --- |
| 1 | `Practice.svelte:401` | `option.description` | 选项描述 |
| 2 | `Practice.svelte:404` | `explainOf(option.id)` | 逐项解析（上一版文档漏算） |
| 3 | `Practice.svelte:428` | `result.question_explanation` | 总解析 |
| 4 | `Exam.svelte:303` | `item.stem` | 交卷后回顾 |
| 5 | `Exam.svelte:315` | `option.description` | 交卷后选项 |
| 6 | `Exam.svelte:318` | `item.option_explanations[option.id]` | 逐项解析 |
| 7 | `Exam.svelte:326` | `item.explanation` | 总解析 |
| 8 | `Exam.svelte:404` | `item.stem` | 考试进行中 |
| 9 | `Exam.svelte:414` | `option.description` | 考试进行中选项 |
| 10 | `Questions.svelte:304` | `item.stem` | 题库列表，走 `plainRich` |
| 11 | `Dashboard.svelte:163` | `q.stem` | 最常错题，`plainRich` |
| 12 | `History.svelte:129` | `row.stem` | 足迹，`plainRich` |
| 13 | `Archive.svelte:91` | `row.stem` | 归档，`plainRich` |
| 14 | `AdminFeedback.svelte:115` | 反馈里的题干 | `plainRich` |
| 15 | `Import.svelte:219` | 导入预览题干 | 后端已 plain 化，前端直接显示 |
| 16 | `Practice.svelte:381` | `current.stem` | **练习页题干，2026-11-09 补**——原清单按「题干」归类时只数了 Exam 的两处，漏了练习页 |

规则：**做题目的时候渲染（1–9、16），做列表的时候 plain 化（10–15）**。

> 第 16 处是上线后被用户发现的：练习页是最高频入口，题干里的 `[!image:…]` 会原样显示成 token。
> 教训是「按页面归类」比「按文件归类」容易漏，所以补了 `bench/rich-usage.ts` 静态扫描（见 §5 风险表）。
列表若渲染图片/公式，会让首屏多出十几个懒加载请求和几十个 MathML 节点。

## 4. 验收清单

**功能**

- [ ] 纯文本旧题显示与改动前一致（截图对比 3 个页面）；
- [ ] 单图、三图连续、图 + 公式混排、长公式（超 390px 宽）四种版式正常；
- [ ] 缩略图点击进全屏，Esc / 点击遮罩 / Android 返回键都能关；
- [ ] 图 404 显示占位而不是破图标；公式语法错显示红字而不是整题崩；
- [ ] 导入含 `[!image:http://…]`、未闭合花括号的文件时，预览里出现逐条提醒但题目仍可导入；
- [ ] 库里存的仍是 `$…$` 与 `[!image:…]` 原文，导出 JSON 与导入前一致。

**质量门禁**

- [ ] `npm run check` 全绿（typecheck + 89 条测试 + `bench/grade.ts` + `bench/size.ts` + `bench/rich-usage.ts`）；
- [ ] 入口 ≤ 120 KB、路由分包 ≤ 40 KB、`math-*` ≤ 96 KB；
- [ ] 首题公式可见 ≤ 300 ms（4G 模拟，DevTools 手测）。

**兼容**

- [ ] Android WebView 109+ 正常渲染 MathML；
- [ ] Android WebView < 109 降到「显示源码」，不出现乱码方块。

## 5. 风险与对策

| 风险 | 影响 | 对策 |
| --- | --- | --- |
| 替换有遗漏 | 某页显示原始 token（**2026-11-09 真实发生：练习页题干**） | ✅ 已落地 `bench/rich-usage.ts`：扫描 `web/src` 模板里对 `stem` / `description` / `explanation` / `option_explanations` 的裸插值（跳过属性与块指令），命中即 `exit 1`；已接进 `npm run check` |
| 行内公式撑高行距 | 做题页按钮跳动 | 禁用 `\displaystyle`（文档约定）+ 视觉复核，不给行内公式留 `min-height` |
| MathML 在老 WebView 退化 | 公式变一行乱码 | T3.1 能力探测 + 源码降级 |
| 体积超预算 | `npm run size` 卡住合并 | P0 就把 `math-` 预算加进去，不要等到 P1 才发现 |
| `{@html}` 引入 XSS 面 | 题面内容进 HTML | 优先 `DOMParser` + `importNode`；Temml `trust:false` |
| 图片防盗链 | `no-referrer` 导致 403 | 文档约定「图床不校验 referer」；组件保留 `referrerpolicy` 可关 |
| 导入垃圾数据 | 坏链接、坏公式进库 | T2.2 截断用 `plainRich`；T2.4 `lintRich()` 非致命 issue + 预览可见（拦不住语义错误，靠编辑页预览） |
| 内存/DOM 膨胀 | 考试页 50 题 × 多公式 | 单题公式上限 30、缓存上限 500、列表 plain 化 |

## 6. 顺序、规模与里程碑

```
T0.1 ─┐
T0.2 ─┴→ T0.3 ─→ T1.1 ─→ T1.4 ─→ T1.5 ─→ P2 ─→ P3 ─→ P4
                 T1.2 ─┘
          T1.3 ─┘
```

- **可并行**：T0.1 与 T0.2；T1.2（看图）与 T1.3（公式）；T2.2 只依赖 T0.2，可与 P1 并行。
- **必须串行**：T0.2 → T1.1（解析类型决定组件 props）；T1.4 → T1.5（没有真实内容不定样式）。

| 里程碑 | 内容 | 规模 |
| --- | --- | --- |
| M1 | P0 合并（无行为变化） | S（1 人日） |
| M2 | P1 完成，管理员灰度 | L（2.5 人日） |
| M3 | P2 完成，出题人可用 | M（1.5 人日） |
| M4 | P3 + P4，全量 | M（1.5 人日） |

合计约 **6.5 人日**；其中 P1 占一半以上，主要是 15 处替换的回归与移动端版式。

## 7. 已定的两件事

1. **图片语法保留可选第三段 thumb**（已实现）：`[!image:src|alt|thumb]`，不传 thumb 就用原图 + CSS 缩放。
2. **旧 WebView 不适配**（已确认）：只按 MathML 支持的现代浏览器渲染；`minSdkVersion = 23` 的老设备上
   公式会退化成 TeX 源码，这是接受的代价，不引入 KaTeX 双引擎。
