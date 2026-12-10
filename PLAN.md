# 工作计划

> 目标与指标见 [GOAL.md](GOAL.md)，技术方案见 [docs/migration-svelte-hono.md](docs/migration-svelte-hono.md)。

## 0. 当前状态

已完成的页面（移动端 390×844 实测）：

- [x] 登录 / 注册（登录后写 Cookie，/me 恢复会话）
- [x] 概览（真实统计、模块分布、最近考试）
- [x] 题库（搜索/题型/模块/难度筛选、分页、收藏）
- [x] 收藏 / 错题（同一列表按 scope 切换）
- [x] 做题（判题、逐项解析、下一题、预取、收藏、退出）
- [x] 模式（五种模式 + 模块练习）
- [x] 考试（20 题/20 分钟、答题卡、交卷判分）
- [x] 记录（练习归档列表）与归档详情
- [x] 监督关系（邀请码、请求、确认/拒绝、撤回）
- [x] 用户管理（新建/改角色/重置密码/删除）
- [x] 题目反馈（列表 + 标记处理）
- [x] 导入题目（JSON 数组）
- [x] 新增 / 编辑题目（选项与答案）
- [x] 学习者概览（管理员/监督员查看）

后端：D1 schema + 10 个索引（`questions.playable` 冗余列曾引入，已于 2026-10-29 移除）；300 题 seed；认证、题库、判题（单次 batch）、概览、模式、记录、考试、监督、管理、导入导出、学习者视图。

测试：`worker/test`（domain + session 单测，API 集成 21 条）全部通过。

补充完成：

- [x] 题目反馈入口（原因 + 补充说明，提交到 `/api/questions/:id/feedback`）
- [x] 导出题目的 UI（导出 JSON 文件）
- [x] ~~左右滑动切题（判题后左滑下一题，右滑回题库）~~ —— 2026-11-03 按 CODE_REVIEW #15 删除
      （事件从未绑定，只留了提示文案；移动端体验也不好），现在切题只用「上一题 / 下一题」按钮
- [x] API 级集成测试（vitest + workerd + 真实 D1，21 条）

- [x] 性能门槛：`npm run bench`（判题 2.1µs/op）+ `npm run size`（首包 19.4KB）+ GitHub Actions `npm run check`

待办：

- [ ] 部署到 Cloudflare 预发域名（需要：D1 数据库 ID、preview 子域、账号授权）

### 已知偏差（2026-11-04 文档校验，逐项核对过源码）

| # | 文档里写着 | 代码实际 | 处理 |
| --- | --- | --- | --- |
| 1 | 8 个索引 + `questions.playable` 冗余列 | schema 10 个索引，`playable` 列已移除 | 文档已改为 10 个索引 |
| 2 | IndexedDB 草稿 / 待提交队列 / 断网自动补交 | 仅 `sessionStorage`（练习、模式、概览）与 `localStorage`（考试草稿、会话缓存），无队列、无重放 | 文档标注为**未实现**，不列为已完成 |
| 3 | 构建期快照 + isolate LRU + ETag 三级缓存；`Server-Timing`；`withSession()` 读副本 | 只有 `scope.ts` 的 30 s 范围缓存 | 文档标注为未落地 |
| 4 | Playwright e2e（AVD + 桌面） | 仓库无 `e2e/` 与 Playwright 配置 | 验收方式第 3 条标注为未建立 |
| 5 | `user_scopes` 无行 = 不受限 | `scope.ts`：无行 = **什么都看不到**（最小可见）；但查询抛错时 `catch` 里 `modules = null` = 兜底放行 | `schema.sql` / 迁移注释已改正，README 补了这条例外 |
| 6 | `docs/styles/audit.css` 审查修复层 | 该文件已不存在，样式并入 `app.css` / `mobile.css` | `ui-ux-audit.md` 已加更正说明 |
| 7 | `docs/design-tokens.css` 与规范同值 | 语义层一致，但有 2 处取值不同（`--content-reading` 720→1000、`--content-standard` 1080→1120）、落地多一层 `--z-drawer: 45`、整组 `--m-*` 移动端令牌文档未收录 | 令牌文件加「只读参考」声明 + 差异附录，**落地以 web 那份为准** |
| 8 | 学习记录「按天聚合」 | `/history` 实际是「练习归档 + 答题足迹」两张表，按会话/单次作答分页，没有按天分组 | README 措辞已改 |

> 上面这些是**文档与实现的偏差**，不是待开发列表。要改实现请另开条目；要保持现状就把文档说清楚——
> 本次整理按后者处理，只动文档与 SQL 注释，不动业务代码。

## 1. 里程碑

| 阶段 | 周期 | 任务 | 交付 | 验收 |
| --- | --- | --- | --- | --- |
| **P0 契约冻结** | 0.5 周 | 46 端点请求/响应 schema；golden JSON；双跑对比脚本 | `shared/` 完整契约 | 每个端点 1 组 golden |
| **P1 全量 API** | 2 周 | D1 层、认证（PBKDF2 兼容）、题库/练习/考试/历史/监督/管理端点 | `worker/` 全量 | 147 场景在 vitest+miniflare 通过 |
| **P1.5 性能基座** | 0.5 周 | 索引迁移（最终 10 个）、`db.batch` 判题、Cookie 身份、isolate 范围缓存 | 迁移 001 | 判题 1 次往返；题库页读行 ≤5 |
| **P2 Svelte 骨架** | 1 周 | 登录、概览、题库列表（筛选/分页）、骨架屏 | 只读页面可用 | Lighthouse 移动端 ≥ 90 |
| **P3 做题核心** | 1.5 周 | 预取、草稿、逐题解析（离线队列未实现，见「0. 当前状态」偏差 #2） | 做题闭环 | 断网答 5 题可补交；p95 ≤ 400ms |
| **P4 考试与记录** | 1 周 | 考试（倒计时/答题卡/自动保存）、历史、收藏/错题、模式 | 完整学习闭环 | 刷新不丢时；交卷幂等 |
| **P5 监督与管理** | 1 周 | 监督关系、用户管理、反馈、导入导出、题目编辑 | 管理闭环 | 权限矩阵用例全绿 |
| **P6 打磨与切换** | 1 周 | e2e、性能预算、灰度、回滚演练 | 生产切换 | 双端 e2e 通过；10%→100% |
| **P7 性能硬化** | 0.5 周 | ETag/Cache API、读副本、`Server-Timing`、CI 卡口 | 性能门禁 | 三项预算全绿 |

合计 **8.5 周**（单人串行；P1 与 P2 可并行）。

## 2. 本轮迭代（Sprint 1：骨架）

范围：仓库与工作区、Hono 入口、会话签名、SPA 壳与路由、设计令牌、契约雏形、单测。

退出标准：

1. `npm run build` 产出 `web/dist`；
2. `npm run dev` 后 `GET /api/health` 返回 200 JSON；
3. 浏览器打开 `/` 显示概览，`/questions` 显示骨架与占位；
4. `npm test` 全绿；
5. 提交记录清晰，README/GOAL/PLAN 就位。

## 3. 性能门禁

| 门禁 | 时点 | 标准 |
| --- | --- | --- |
| G1 | P1.5 后 | 判题 1 次 D1 往返；题库页读行 ≤5；CPU ≤0.5ms |
| G2 | P3 前 | 提交 p95 ≤ 250ms（本地区） |
| G3 | P6 前 | LCP ≤2.5s、INP ≤200ms、首包 ≤120KB |

未过门禁不进入下一阶段。

## 4. 风险与对策

| 风险 | 对策 |
| --- | --- |
| 模板/过滤器语义丢失 | 先写单测再移植，用旧版 147 用例对拍 |
| 时区/日期（复习调度） | 固定时区注入 + 跨日用例 |
| 首包过大 | CI 体积预算 + 路由级拆分 |
| iOS WebView 兼容 | AVD + 真机验证，`svh/dvh` 与 `env()` |
| 灰度期数据双写 | 新实现写库，旧实现只读校验 |

## 5. 变更记录

- 2026-11-28：**20 味药材辨认题线上验收**。使用用户 ZIP 内第 1–20 味的 20 张原图制作单选题，通过正式资源导入新增题号 1119–1138；预览无写入、图片逐字节比对、ETag/304、重复跳过与 20/20 判题通过，真实 Edge 桌面/手机看图及提交验收通过。验证正常后更新字段模板的 `_图片资源模板` 与出题指南；详见 [验收记录](docs/r2-online-verification-2026-11-28.md)。

- 2026-11-28：**JSON 内嵌图片导入**。新增可选 `resources` 对象（MIME + 纯 base64）与 `[!image:resource:资源名]` 引用；预览只校验，确认时上传实际引用图片并替换为正式 URL。资源错误阻止整份导入；按图片内容哈希复用对象，兼容已有去重策略。单图 5 MiB、资源合计 10 MiB、请求 16 MiB、最多 50 个资源。导出保持 URL，不内嵌 base64；示例见 `docs/questions-with-resources.example.json`。

- 2026-11-28：**R2 题目图片接入**。新增管理员上传接口、本站图片读取接口与编辑页上传入口；使用可选 `MEDIA_BUCKET` 绑定，无需 S3 密钥。支持最多 5 MiB 的 PNG/JPEG/WebP/GIF/AVIF，随机 key、内容签名校验与 ETag 缓存；图片持链公开读取，不跟随题目模块权限。上传不改题库格式，不自动清理未引用图片。部署与使用说明见 [R2 存储](docs/r2-storage.md)。

- 2026-11-09（实施）：**题面富文本 P0/P1/P2 落地（导入校验除外）**。新增 `shared/src/rich.ts`（图片 / 公式
  分段、plain 化、`insertRich` 插入、`normalizeMathDelimiters` 定界符归一，35 条单测）、
  `web/src/components/RichText.svelte`、`MediaThumb.svelte`、`MediaViewer.svelte`、
  `RichToolbar.svelte`、`web/src/lib/math.ts`（Temml 懒加载 + 缓存 + 失败回退）；题干 / 选项 / 解析
  共 15 处插值收口到 `RichText`，列表 6 处改用 `plainRich`；编辑页加题干 / 解析实时预览、选项富文本预览、
  「插图 / 行内公式 / 块级公式」插入按钮与粘贴归一；导入预览先在 `admin.ts` 里 `plainRich` 再截断。
  `bench/size.ts` 为第三方懒加载块单列预算（`math-` 前缀 96 KB），实测 58.9 KB；入口 23.9 KB 基本持平。
  `npm run check` 全绿（74 条测试）。**未做**：导入公式语法校验（会 +190 KB Worker 包体）、符号面板、
  旧 WebView 适配（按用户要求取消）。

- 2026-11-09：**题面富文本（图片 + 公式）方案定稿并出工作计划**（仍未动业务代码）。图片采用「运行时解析 +
  文本原样存储」（`docs/image-embed-options.md` 方案 A）；公式采用「Temml → MathML、懒加载」
  （`docs/math-render-options.md` 方案 B，55.0 KB gzip、零字体）。补了出题人撰写规范
  `docs/math-authoring-guide.md`（`$…$` / `$$…$$`、转义、CSV/JSON 转义差异）与分四个阶段的工作计划
  `docs/rich-text-work-plan.md`（P0 基建 → P1 渲染 → P2 出题链路 → P3 兼容 → P4 验收）。
  需要替换的题面文本由原估 14 处订正为 **15 处**（补上 `Practice.svelte:404` 的逐项解析）。

- 2026-11-04：**文档清理与偏差标注（只动文档与 SQL 注释，不改业务代码）**。GOAL/PLAN/迁移方案里
  与实现对不上的表述逐条改正或就地标注：索引数由「8 个 + `playable` 冗余列」改为「10 个」；离线
  IndexedDB 队列、三级缓存（`ETag`/快照/`withSession`）、`Server-Timing`、Playwright e2e、线上 RUM
  一律标为**未实现**而非已完成；`schema.sql` 与 `migrations/0002_user_scopes.sql` 的「无行 = 不受限」
  注释反了，改成「无行 = 不可见」（`scope.ts` 实际语义，2026-10-29 起生效）；`docs/ui-ux-audit.md`
  引用的 `styles/audit.css` 早已并入 `app.css` / `mobile.css`，改为说明；`docs/design-tokens.css`
  声明为**只读参考**并附与 `web/src/styles/tokens.css` 的差异附录（2 处取值、1 个新增层级、1 组移动端令牌；落地以 web 那份为准）；
  README 的练习模式与学习记录描述按实际页面订正。偏差清单见本文「0. 当前状态 · 已知偏差」。

- 2026-11-03：**按 Code Review 落实安全与体验修复**（详见 CODE_REVIEW.md 中各项标注）。安全：
  写请求增加 Origin 受信校验与 `application/json` Content-Type 要求（`worker/src/cors.ts`、
  `worker/src/index.ts`）；新增 `users.session_version`（迁移 `0003_session_version.sql`，**部署时需
  执行 `npx wrangler d1 migrations apply exam-master --remote`**），密码重置/角色变更递增版本，
  写请求校验会话版本实现撤销；删除管理员授予/降级角色接口，角色只允许 supervisor/learner，
  管理员由部署方改库维护（`scope.ts` 改为查库判断管理员）。体验：视图按 `router.routeId`
  重挂载解决同组件路由切换不刷新；路由与题库列表增加请求代次防乱序；`/exam/current` 统一恢复
  本地草稿；导入预览内容/策略变化后失效需重新校验；题库页 JSON 导出改用默认导出契约并新增
  `format=raw` 程序契约与导出测试；顺序练习进度按「模块+题型」隔离存储；练习页离开（路由切换
  与 pagehide）自动用 `keepalive` fetch 归档会话；删除滑动切题残留代码与提示。

- 2026-10-29：**专注练习页改版**。删除「按题目模块练习」栏目；随机/顺序/复习三张入口卡上加模块
  下拉勾选（显示各模块及题数，不勾 = 全部，选择按入口分别记在 sessionStorage），跳转带
  `?modules=a,b`。后端练习过滤升级为多模块：`PracticeFilter.modules`，`/start`、`/batch` 接受
  `modules`（数组或逗号串，兼容旧 `module`），`/question/:id` 接受 `modules` 查询参数。

- 2026-10-29：**题库权限语义改为默认最小可见**。`user_scopes` 无行 = 什么都看不到（新用户默认），
  有行 = 仅这些模块，`*` 行 = 全部（含未来新增），管理员不受限；`PUT /users/:id/scope` 收到 `*`
  时只存 `['*']`，用户管理页提供「授权全部模块 / 清空（不可见）」。既有测试的注册辅助函数改为
  注册后直接授予 `*`。
- 2026-10-29：**题库权限与批量维护**。新增 `user_scopes(user_id, module)`（迁移 `0002_user_scopes.sql`）；
  `worker/src/scope.ts` 统一出 SQL 片段并在 isolate
  内缓存 30s（写范围/改角色时失效）。题库列表与详情、练习取题（random/sequential/wrong/favorites/review）、
  考试组卷、仪表盘/模式/导航/学习者进度统计全部按范围过滤，范围外题目一律 404。
  新增 `DELETE /api/admin/questions/:id` 与 `POST /api/admin/questions/bulk-delete`（≤500 条，
  级联清理 history/favorites/review_schedule/option_orders/question_feedback）；题库页加多选、全选与批量删除，
  用户管理页加「题库范围」按模块勾选。
- 2026-10-29：**移除 `questions.playable` 冗余列**。题目是否可练由管理员在后台自行维护，读路径不再按
  payload 推导过滤（题库列表/练习取题/组卷/统计一律查全表），写路径不再写该列、`issue` 提示字段一并删除。
  同批修复「错题模式」取题的 500（`SELECT DISTINCT … ORDER BY MAX()` 在 SQLite 非法，改为 `GROUP BY`）。
- 2026-10-29：题库导入/导出与「题库模板.json」对齐。新增 `worker/src/domain/questionFile.ts` 做统一归一
  （中文键、`{题目:[…]}`、字母/序号/原文/判断题答案、CSV），导入改为「校验预览 → 确认导入」两段式，
  写库走 `db.batch()`，导出默认输出模板格式，CSV 表头错位修复。
- 2026-10-17：建立骨架（Hono + Svelte 5 + 共享契约 + 会话签名 + 单测）。