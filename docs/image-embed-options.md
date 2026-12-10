# 题面图片嵌入方案（提案）

> 状态：**提案，未实施**。本文只讨论「怎么嵌、存在哪、怎么显示」，不含上传与存储实现——
> 图片由出题人自带图床 / R2 公共桶提供，应用只保存 URL。
>
> 目标：题干、选项、解析里可以写 `[!image:https://…]`，页面上显示为缩略图，点开全屏看图。

## 0. 先说结论

推荐 **方案 A（运行时解析 + 文本原样存储）**，并把解析器放进 `shared/`、渲染收敛到一个组件。
它不改 schema、不改导入导出契约、不引依赖，体积成本约 +1.5 KB gzip，能覆盖 95% 的需求。

只有在出现下面任一诉求时才升级到 **方案 C/D**：需要管理端审核图片、需要批量把旧图床域名换成新域名、
需要统计「哪些题有图 / 图挂了多少」。届时解析器不用重写，只是把解析结果落库。

**不推荐方案 E（上完整 markdown）**：会顶到 `bench/size.ts` 的 40 KB 分包预算，而且题目真正需要的
只有「图片 + 换行 + 强调」，为此引 `marked` + `DOMPurify` 不划算。

## 1. 现状约束（这些事实决定了方案长什么样）

| # | 代码事实 | 对方案的影响 |
| --- | --- | --- |
| 1 | 题面是纯文本：`questions.stem`、`payload.options[].description`、`payload.options[].explanation`、`questions.explanation` 全是 `TEXT` | 无需迁移即可存 token；但图片必须靠渲染层识别 |
| 2 | 前端全部是转义插值：题干 8 处（练习、考试两处、题库、归档、足迹、概览、反馈、导入预览）+ 选项/解析 7 处（`Practice.svelte:401/404/428`、`Exam.svelte:315/318/326/414`） | 要让图片生效，这些点必须换成同一个组件；散着改会漂 |
| 3 | `.question-stem { white-space: pre-line }`（`web/src/styles/app.css:1237`） | 换行已经是版式的一部分；token 必须能拆成「文本段 + 图片块」，不能整串塞进一个文本节点 |
| 4 | 无 markdown / 富文本依赖，`web/package.json` 只有 `@easytrain/shared`；预算入口 120 KB、分包 40 KB（`bench/size.ts`） | 自己写 1 KB 级解析器，别引库 |
| 5 | 导入归一化 `text()` 只做 `String(v).trim()`（`worker/src/domain/questionFile.ts:105`），内部换行与 token 原样保留 | token 可以安全穿过导入；导出直接回写 `question.stem`（`worker/src/routes/admin.ts:296`），天然保真 |
| 6 | 导入预览把题干截到 42 字（`worker/src/routes/admin.ts:441`）；题库列表、足迹、监督反馈都直接显示 `stem` | 列表/预览必须先「plain 化」，否则会看到 `[!image:https://cdn…` 这种残句 |
| 7 | 已有原生 `<dialog class="bottom-sheet">`（`web/src/routes/Exam.svelte:435`，样式 `app.css:1862`） | 全屏阅读器沿用 `<dialog>` + `::backdrop` + Esc，交互习惯统一 |
| 8 | `worker/src/index.ts` 只做了会话与 CSRF，没有任何 `Content-Security-Policy` / `Referrer-Policy` | 外链图片会把 referer、IP、UA 送给第三方图床；要治理得单独加响应头 |
| 9 | `web/index.html:5` 的 viewport 没有 `user-scalable=no` | 全屏看图可以直接用系统双指缩放，不必自己写缩放引擎 |
| 10 | 移动壳没有自定义 `backButton` 处理（默认 WebView 历史栈） | 全屏打开时按 Android 返回键会**退出页面**而不是关图，需要在打开时压一条 history |
| 11 | 搜索走 `stem LIKE`，没有全文索引 | 图片 URL 会进入搜索匹配范围（影响很小），但会让「搜 URL 片段命中题目」——可接受，不必处理 |

## 2. 五个可选方案

按「**解析在哪发生**」和「**解析结果存在哪**」两个维度拆，方案之间是递进关系，不是互斥。

### 方案 A：运行时解析，文本原样存储（推荐起点）

- **做法**：`stem` 里存原始 token；渲染时 `parseMedia(text)` 拆成 `{kind:'text'|'image'}` 段，
  文本段照旧用 `pre-line`，图片段渲染成缩略图按钮。新增 `shared/src/media.ts`（解析 + plain 化）、
  `web/src/components/QuestionText.svelte`（渲染）、`web/src/components/MediaViewer.svelte`（全屏）。
- **改动面**：`shared/` 1 个文件、`web/` 2 个组件 + 1 组样式、8+7 处渲染点替换；**后端零改动**。
- **优点**：schema 不动、导入导出不动、旧数据自动生效（旧文本没有 token → 解析结果就是一段文本）；
  随时可以回滚（删组件换回 `{stem}` 即可）。
- **代价**：每次渲染都解析（300 题规模、单题文本 < 2 KB，可忽略）；导入时无法阻止作者写坏链接；
  列表需要额外调 `plainMedia()`。
- **适合**：现在就要能看图，先把渲染做对。

### 方案 B：A + 导入时校验（治理，仍不落库）

- **做法**：在 `parseQuestionFile()` 里对 `stem` / 选项 / 解析跑同一个 `parseMedia()`，
  把问题写成**非致命** `ParseIssue`（`{ index, field, message, fatal:false }`），预览页照常显示、照常可导入。
  校验项：非 `https`、超长 URL、单题超过 N 张、host 不在白名单。
- **改动面**：`worker/src/domain/questionFile.ts` 一处 + 预览页展示 issue 的样式；仍然零 schema 变更。
- **优点**：作者在「校验预览」阶段就能看到「这题图片链接是 http，线上会被浏览器拦」；
  可以和方案 A 共用同一份解析器，规则不会两处漂移。
- **代价**：白名单一旦启用，历史题目里不在白名单的图会变成「已导入但有告警」，需要一次清洗窗口。
- **适合**：多人出题、图床域名相对固定。

### 方案 C：解析结果落库（`payload.media`），文本仍保留

- **做法**：保存/导入时把解析结果写进 `payload.media`（`[{src, alt, thumb, index}]`），
  读路径优先用 `media`，缺失时回退到运行时解析（懒迁移，不批量改库）。
- **改动面**：`shared/` 契约加可选字段、`worker` 的新增/编辑/导入三条写路径、前端读 `media`；
  导出仍用 `stem` 原文，保证往返一致。
- **优点**：解析只做一次；可以在写入时拒绝坏 URL（致命 issue）；未来「批量换图床」只需改 `media`。
- **代价**：两处真相（`stem` 原文 vs `media` 结构化）需要一条不变式：**`media` 永远是 `stem` 的派生物**，
  编辑时必须同步重建，否则会出现「文本改了、图还是旧的」。这是这个方案唯一真正的风险点。
- **适合**：图多、需要审核或批量运维。

### 方案 D：独立 `question_media` 表

- **做法**：`question_media(id, question_id, url, thumb_url, alt, width, height, sort, status)`，
  题目与会话解耦；管理端可列出「所有外链图片」并逐个审核/替换。
- **改动面**：迁移 1 个、题目删除级联、导入导出映射、权限范围过滤（图片也跟着 `user_scopes` 走）、
  读路径从 1 次查询变 2 次（或 JOIN）。
- **优点**：唯一能支撑「图片资产台账」的形态——统计多少个外链、按域名分组、批量替换、标记失效。
- **代价**：改动最大，且和「存储不归应用管」的前提有点矛盾：应用只存 URL，却要维护一张资产表。
  另外判题热路径要多一次查询，和 0.5 ms CPU / 1 次往返的预算相冲突（可缓存，但复杂）。
- **适合**：真的要长期运营一个多作者题库，且图片会失效、会搬家。

### 方案 E：完整 markdown 子集（不推荐）

- **做法**：引 `marked`（或 `micromark`）+ `DOMPurify`，`{@html}` 渲染，图片只是其中一个语法。
- **优点**：作者熟悉、能写粗体/列表/表格。
- **代价**：两个库 gzip 后 30 KB 上下，直接吃掉分包预算的 3/4；`{@html}` 把 XSS 面从「属性值」扩大到
  「整段 HTML」，必须严格 sanitize；而题目实际只需要图片、换行、偶尔强调。
- **结论**：不做。要强调就用文本约定（如 `**…**` 只做 `<strong>` 的一种，自己 20 行解析），不必上整套 markdown。

## 3. 方案对比

| 维度 | A 运行时 | B A+校验 | C 落库 media | D 独立表 | E 完整 markdown |
| --- | --- | --- | --- | --- | --- |
| schema 变更 | 无 | 无 | `payload` 加字段 | 新表 + 迁移 | 无 |
| 后端改动 | 无 | 导入校验 1 处 | 3 条写路径 | 全链路 | 无（但前端重写渲染） |
| 导入能否拦截坏链 | 否 | 告警 | 可拦截 | 可拦截 | 需自行校验 |
| 导出保真 | 天然 | 天然 | 需保证派生一致 | 需 join 回文本 | 天然 |
| 渲染成本 | 每次解析（<0.1 ms） | 同 A | 一次解析 | JOIN / 二次查询 | 解析 + sanitize |
| 体积成本 | ~1.5 KB | ~1.5 KB | ~2 KB | ~2 KB | +30 KB |
| 批量换图床 | 改库文本（危险） | 同 A | 改 `media` | 改表，最安全 | 同 A |
| 实施风险 | 低 | 低 | 中（双真相） | 高 | 高（预算 + XSS） |
| 建议 | ✅ 第一期 | ✅ 第二期 | 视需求 | 视需求 | ❌ |

## 4. 语法草案

### 4.1 基本形式

```text
[!image:https://img.example.com/q/1024/a.webp]
[!image:https://img.example.com/q/1024/a.webp|受力分析示意图]
[!image:https://img.example.com/q/1024/a.webp|受力分析示意图|https://img.example.com/q/1024/a-thumb.webp]
```

| 位置 | 含义 | 必填 | 规则 |
| --- | --- | --- | --- |
| 第 1 段 | 原图 URL | 是 | 仅 `https://`，绝对地址，长度 ≤ 2048，不含空白与 `< > "` |
| 第 2 段 | alt / 图注 | 否 | ≤ 120 字，纯文本（不再解析嵌套语法） |
| 第 3 段 | 缩略图 URL | 否 | 同 URL 规则；缺省时缩略图用原图 + CSS 缩放 |

- **成一组的写法**：连续两行以上的 token 自动并成一行网格（2 列），点开任意一张进入阅读器后可用 ←/→ 翻；
  不需要额外的 `[!gallery:…]` 语法。
- **位置**：token 可以出现在任意位置，但**建议独占一行**。独占行 → 块级缩略图；混在句子里 → 也按块级渲染
  （先输出前面的文字，再另起一行放图），避免 `pre-line` 下图片把行高撑乱。
- **转义**：`\[!image:…]` 渲染为字面量 `[!image:…]`（作者想讲语法本身时用）。
- **未知/非法 token**：**原样显示为文本**，不吞掉、不报错。宁可作者看到一串奇怪字符，也不要静默丢内容。
- **上限**：单条文本 ≤ 12 张图，整题（题干 + 选项 + 解析）≤ 20 张，超出部分按文本显示。

> 与 Obsidian 的关系：这是**仿 callout 风格的自定义语法**，不是 Obsidian 标准（Obsidian 用 `![[file]]` 或
> `![]()`）。保留 `[!image:…]` 的理由是它对纯文本最友好——不依赖 `[]()` 的嵌套括号，CSV 与正则都好处理。
> 如果希望兼容 `![](url)`，解析器加一条分支即可（见 §10 待拍板）。

### 4.2 三种题面位置的示例

```text
题干：
如图所示，物块在斜面上匀速下滑，求摩擦力大小。
[!image:https://img.example.com/q/1024/free-body.webp|受力分析：重力、支持力、摩擦力]

选项 B：
沿斜面向上
[!image:https://img.example.com/q/1024/b.webp|B 选项示意]

总解析：
先分解重力，再对斜面方向列平衡方程。
[!image:https://img.example.com/q/1024/solution.webp|解题步骤]
```

## 5. 渲染与交互规格

### 5.1 组件划分

```ts
// shared/src/media.ts —— 前后端共用，唯一解析点
export type MediaSegment =
  | { kind: 'text'; text: string }
  | { kind: 'image'; src: string; alt: string; thumb: string };

export function parseMedia(text: string): MediaSegment[]; // 非法 token 原样留在 text 段
export function plainMedia(text: string, placeholder = '［图］'): string; // 列表/搜索/截断用
```

```svelte
<!-- web/src/components/QuestionText.svelte -->
<QuestionText text={current.stem} kind="stem" />   <!-- stem | option | explanation -->
```

- **只做一种渲染**：文本段用 `<span>`（继承 `white-space: pre-line`），图片段用
  `<figure class="media-thumb"><button><img></button><figcaption></figcaption></figure>`。
- **绝不 `{@html}`**：URL 与 alt 走属性绑定，Svelte 自动转义；这也让方案 A 的 XSS 面等于「图片地址填错」。

### 5.2 缩略图

> 落地后的尺寸、间距、失败态与交互态以 [rich-text-visual-spec.html](rich-text-visual-spec.html) §02 为准，下面的表格是方案阶段的取值。

| 项 | 桌面 | 手机（≤767） |
| --- | --- | --- |
| 单图最大高 | 160 px | 120 px |
| 单图最大宽 | 100%（上限 480 px） | 100% |
| 多图网格 | 2 列，gap 12 | 2 列，gap 8 |
| 圆角 / 描边 | `--radius-sm` / 1px `--line-container` | 同 |
| 底色 | `--bg-subtle`（透明图也能看清边界） | 同 |
| 触摸目标 | 缩略图本身 ≥ 44 px 高 | 同（`--m-touch`） |

- `<img loading="lazy" decoding="async" referrerpolicy="no-referrer">`；
- **图与图注居中**：`.media-thumb` 是 `flex-direction: column` + `align-items: center`，图片框与图注
  都在题干内容区的中线上，图注 `.media-caption` 再加 `text-align: center`——图注换行时多行也居中，
  不会出现「首行跟图居中、末行退回左对齐」。图注短（如「图注」两个字）时视觉上就是挂在图片正下方；
- **防抖动**：URL 拿不到原始宽高，先按 16:9 预留 `min-height`（桌面 160 / 手机 120），加载完成后按实际比例收敛，
  避免做题页在图片加载时把「提交」按钮顶走；
- 加载失败：替换为「图片加载失败 · 打开原图」的占位块（保留 alt 文本），不要让浏览器显示破图标；
- 长按/右键：保留系统菜单（用户可能想保存或复制地址），不拦截。

### 5.3 全屏阅读器

- 复用原生 `<dialog class="media-viewer">` + `showModal()`，`::backdrop` 用 `rgb(0 0 0 / .92)`；
- 图片 `max-width:100vw; max-height:100dvh; object-fit:contain`，不加圆角与阴影；
- 顶部工具条：关闭（左上，44×44）、`1 / 3` 计数、原图链接（右上，`target=_blank`）；
- 键盘：`Esc` 关闭（dialog 原生）、`←/→` 切换、`+/-/0` 缩放（若启用自定义缩放）；
- 移动端：依赖系统双指缩放（viewport 未禁缩放），不做手势切图——和 `mobile-design-spec` 里
  「做题页不做滑动切题」的结论保持一致；
- **Android 返回键**：打开时 `history.pushState({ viewer: true }, '')`，监听 `popstate` 关闭；
  否则壳里按返回会退出整个做题页（`<dialog>` 不接管系统返回）；
- 关闭后把焦点还给触发缩略图；打开期间 `body` 锁滚动（与 `Shell.svelte` 抽屉同一套做法）；
- 动效：仅 `opacity` 150 ms；`prefers-reduced-motion` 下 1 ms。

### 5.4 列表与预览的「plain 化」

这些地方**不要**渲染图片，统一 `plainMedia()`：

| 位置 | 处理 |
| --- | --- |
| 题库列表 `Questions.svelte:304` | `plainMedia(item.stem)`，长文本仍按现有 CSS 截断 |
| 学习记录 / 答题足迹 `History.svelte:128-129` | 同上 |
| 归档明细 `Archive.svelte:91` | 同上 |
| 概览「最常错题」`Dashboard.svelte:163` | 同上 |
| 监督反馈 `AdminFeedback.svelte:115` | 同上 |
| 导入预览 `Import.svelte:219` / 后端 42 字截断（`admin.ts:441`） | 后端截断前先 `plainMedia`，前端再渲染文本 |

列表里用 `［图］` 占位而不是删掉，作者能一眼看出「这题有图」。

## 6. 安全与来源治理

| 风险 | 说明 | 对策 |
| --- | --- | --- |
| XSS | token 只进 `<img src>` / 文本节点，不进 HTML | 不 `{@html}`；URL 仅允许 `https:`；拒绝 `javascript:` / `data:` / `blob:` |
| 混合内容 | https 页面加载 http 图会被浏览器拦 | 解析阶段直接拒绝 `http:`，按文本显示 |
| SVG | `<img>` 里的 SVG 不能执行脚本，但单独打开是独立页面 | 允许；若担心可加扩展名黑名单 |
| 隐私 | 第三方图床能拿到访问者 IP、UA、referer（可能含题目 id） | `referrerpolicy="no-referrer"`；推荐自建 R2 + 自定义域 |
| 防盗链 | 图床开了 referer 白名单时，`no-referrer` 会被 403 | 二选一：要么图床不校验 referer，要么组件去掉 `no-referrer`（记在部署文档里） |
| 图片炸弹 | 超大图拖慢移动端 | 数量上限 + `loading=lazy` + 建议两档尺寸（§7） |
| 外链失效 | 图床换域名/删文件 → 题目永久缺图 | 失败占位 + 原图链接；长期靠方案 C/D 做资产台账 |
| SSRF | 当前不代理图片，浏览器直连，无 SSRF | **不要**为了缩略图加「Worker 抓图」——一旦加了就必须做 host 白名单 |

CSP 现状是**完全没有**。如果后续要加，图片相关的部分大致是：

```text
Content-Security-Policy: default-src 'self'; img-src 'self' https://img.example.com;
                         script-src 'self'; style-src 'self' 'unsafe-inline'; object-src 'none'
```

注意：CSP 会把「作者随便贴图床」变成「必须提前登记域名」。这属于治理决策，建议和 §10 的白名单问题一起拍板，
不要顺手加。

## 7. 存储侧约定（出题人自建，非本仓库代码）

应用只存 URL，但「缩略图是否真的小」取决于图床怎么放图。给作者的约定建议：

| 项 | 建议 | 原因 |
| --- | --- | --- |
| 桶 | R2 公共桶 + 自定义域（如 `img.example.com`） | 与站点同厂、延迟低、无防盗链折腾 |
| 访问方式 | 公共读，**不要**签名 URL | 签名会过期，题库是长期内容 |
| key | `q/{questionId}/{contentHash}.webp` | 内容寻址，可放心 `immutable` 缓存 |
| 缓存头 | `Cache-Control: public, max-age=31536000, immutable` | 换图就换 key，不靠过期 |
| 尺寸 | 原图 ≤ 1600 px 长边；另出 `-thumb` ≤ 480 px | 缩略图 20–40 KB，点开才拉原图 |
| 格式 | WebP（兼容性够）/ AVIF（更小） | 手机流量敏感 |
| CORS | 不需要（`<img>` 不校验 CORS） | 除非将来要 canvas 导出 |

**缩略图的三种实现，按成本排序**（决定语法要不要第三段）：

1. **单文件 + CSS 缩放**（零成本，但点开前就下载了原图，移动端费流量）；
2. **双文件 + 第三段 `thumb` URL**（作者多传一张，体验最好，语法略长）；
3. **图床支持参数化缩放**（`?w=480` 或 Cloudflare Image Resizing `/cdn-cgi/image/width=480/…`，
   需要 Images 或 Image Resizing，付费；语法只存一个 URL）。

> 建议默认支持第 2 种（第三段可选），第 1 种作为缺省回退，第 3 种不写进语法——作者想用就用同一个 URL 带参数。

## 8. 导入 / 导出 / 编辑体验

- **导出**：`stem` 原样输出（`admin.ts:296`），token 跟着走；CSV 单元格已处理逗号/引号/换行
  （`admin.ts:283`），所以含逗号的 URL 不会错列；
- **导入**：方案 B 起加非致命 issue，文案示例：
  - `第 12 题 · 题干：图片链接必须是 https，已按文本保留`
  - `第 30 题 · 选项 C：单题图片超过 12 张，超出的按文本显示`
- **模板**：在 `db/seed.sql` 的示例题与导出模板里各放一道带图题，作者照抄即可；
- **编辑页**（已实施）：`Edit.svelte` 的题干与总解析下方各有「插图 / 行内公式 / 块级公式」工具条：
  - 「插图」在光标处插入 `[!image:|图注]`，并把 `https://` 选中——作者直接粘贴地址即可覆盖，
    比弹窗少一次交互，也不用为「图注可空」单独设计表单；
  - 题干、总解析实时预览；选项内容含 token 时才显示预览（选项是单行 input，不适合塞工具条）；
  - 没有选中任何内容时插到光标；块级公式会补齐独占一行所需的换行。
  预览直接复用 `RichText.svelte`，与做题页同一套渲染。
- **搜索**：`stem LIKE` 会把 URL 当普通文本匹配，可接受；若介意，可在搜索前对关键词做 `plainMedia` 无关的
  简单过滤（当前不建议动）。

## 9. 分期与验收

| 期 | 范围 | 验收 |
| --- | --- | --- |
| **P1 渲染** ✅ | `shared/src/rich.ts`、`RichText.svelte`、`MediaThumb.svelte`、`MediaViewer.svelte`、8+7 处替换、列表 plain 化、样式 | 手机 390×844 与桌面：缩略图不超宽、不抖动；点开全屏、Esc/返回键可关；`npm run size` 仍绿；旧题（无 token）显示不变 |
| **P2 治理** ✅ | 编辑器插入 + 预览；导入静态自检 issue（`lintRich`，非致命）；`referrerpolicy`。未做：host 白名单（可选）、模板示例 | 导入含 `http://` 图的文件时预览出现告警且可继续；白名单外域名按策略拦或告警；编辑页能插入并预览 |
| **P3 资产化（可选）** | `payload.media` 或 `question_media`、批量换域名、失效检测 | 换图床只需改一处；管理端能列出全部外链图片 |

P1 的全部改动都不碰 `worker/` 的运行时逻辑，可以当纯前端特性灰度：先给管理员账号看，确认版式没问题再放开。

## 10. 需要拍板的问题

1. **缩略图**：接受「先下原图再 CSS 缩小」（方案 1），还是要求作者传两档（方案 2）？这决定语法要不要第三段。
2. **白名单**：图片域名是否要限制？限制=导入可拦、CSP 可收紧，但作者换图床要改配置；不限=最灵活但等于放弃治理。
3. **范围**：只题干，还是选项/解析也支持？建议都支持——解析器相同，只是多替换几处。
4. **兼容**：要不要同时认 `![](url)` 和 Obsidian 的 `![[file]]`？加分支很便宜，但会多一套边界要测。
5. **审核**：是否需要「管理端看到所有外链图片」？需要就直接排方案 C/D，不需要就停在 A/B。
6. **失效兜底**：图床挂了，是只显示占位，还是让 Worker 代理并缓存一份？后者违背「存储不归应用管」的前提，
   且引入 SSRF 面，默认不做。

## 11. 如果还要支持公式

见 [math-render-options.md](math-render-options.md)。两者共用一条链路，合并时只改两处命名：

- `parseMedia()` → `parseRich()`，分段多一种 `{ kind: 'math' }`；
- `plainMedia()` → `plainRich()`，公式转成源码或 `［式］`。

组件树、16 处替换点、列表 plain 化清单都不变。引擎（Temml 55 KB / KaTeX 76.5 KB gzip）默认懒加载，
不进首包，也不改变本文对各方案的体积估算——唯一要动的是 `bench/size.ts` 给第三方懒加载块单列预算。

## 12. 排障：图片不显示时按这五步查

1. **原文是否成 token**：库里存的必须是 `[!image:https://…|图注]` 一整段，`[!image:` 之后紧跟
   `https://`，用 `]` 收尾。少一个 `]`、写成小写 `[!Image:`、中间夹换行，都会退回普通文本（设计如此，不静默吞内容）。
2. **页面位置对不对**：做题页（练习 / 考试 / 交卷回顾）走 `<RichText>`，会渲染成缩略图；
   题库列表、足迹、归档、导入预览走 `plainRich()`，只显示 `［图］` 占位——**列表里看不到图是预期行为**，
   免得首屏多出十几个懒加载请求。
3. **URL 合规**：只认 `https://` 绝对地址。`http://`、`//cdn.example.com/a.webp`（协议相对）、
   `data:`、`javascript:` 一律当文本。URL 里不要有空格和 `< > "`。
4. **是否 404 / 防盗链**：缩略图挂了会先自动退回原图；原图也挂才显示「图片加载失败 · 打开原图」，
   点它可以直连打开，用来区分「图床挂了」和「页面没渲染」。图片请求带 `referrerpolicy="no-referrer"`，
   如果图床强制校验 Referer，会 403，需要在图床侧放行或去掉该属性。
5. **代码是否漏改**：`npm run rich`（`bench/rich-usage.ts`）会扫出模板里对 `stem` / `description` /
   `explanation` 的裸插值。2026-11-09 练习页题干就是这么漏的——原清单只数了考试页的题干，漏了练习页。
