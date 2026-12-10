# 迁移方案：Svelte 5 + Hono（TypeScript）前后端分离

> 目标：把终端体验做到接近原生 App（瞬时切换、乐观更新、离线可用、弱网可忍），
> 同时把 Worker 的 CPU 从"Jinja 渲染"里彻底解放出来（页面 HTML 交给客户端生成）。
>
> 迁移前的实现是开源项目 EXAM-MASTER（Flask + Jinja + SQLite），
> 署名与许可见 [THIRD-PARTY-NOTICES.md §1](../THIRD-PARTY-NOTICES.md)。

> **文档状态（2026-11-04 校验）**：这是**迁移前的设计稿**，保留当时的推演过程，不是实现说明。
> 文中被放弃或简化掉的方案已就地标注「未落地 / 已改」；进度与偏差以 [PLAN.md](../PLAN.md)「0. 当前状态」为准。
> 已知主要偏差：`questions.playable` 冗余列已移除、`user_scopes` 表是新增的（不是「不改表结构」）、
> 离线队列与 IndexedDB 从未实现、`cache.ts` / `offline.ts` / `prefetch.ts` 三个文件不存在、
> `Server-Timing` 与 `withSession()` 读副本未落地。

## 1. 目标与非目标

**体验目标（可验收）**

| 指标 | 目标 |
| --- | --- |
| 首屏（4G、冷缓存） | LCP ≤ 2.5s，首包 JS ≤ 120 KB gzip |
| 路由切换 | ≤ 100 ms 出内容（骨架屏不算内容） |
| 提交答案 → 出解析 | 本地缓存命中 ≤ 150 ms；网络 ≤ 400 ms（p95） |
| 断网 | 可继续答题，恢复后自动补交，不重复不丢 |
| 交互 | INP ≤ 200 ms；动画 60 fps；尊重 `prefers-reduced-motion` |
| 弱网 | Save-Data / 2G 下自动关预取与动画，只发必要请求 |

**非目标**

- 不做 SSR/SEO（登录后应用，无搜索引擎需求）；
- 不引入 Service Worker 做整站 shell 缓存（沿用你之前的约束）；
- ~~不改 D1 表结构，不改 Capacitor 壳（远程 URL 不变，App 自动受益）~~
  **（已改）**：为了「按模块授权」新增了 `user_scopes` 表（迁移 `0002`），并给 `users` 加了
  `session_version`（迁移 `0003`）；表结构确实动过。Capacitor 壳部分仍然成立。

## 2. 目标架构

```
┌────────────────────────── Cloudflare Worker（单实例） ──────────────────────────┐
│  Static Assets (web/dist)                     Hono (TypeScript)                          │
│  ├─ /index.html, /assets/*.js|css            ├─ /api/auth/*      登录/注册/登出/会话     │
│  └─ SPA fallback → index.html                ├─ /api/dashboard   概览聚合                │
│                                              ├─ /api/questions   题库列表/详情/收藏/标签 │
│  Svelte 5 SPA（客户端渲染）                   ├─ /api/practice/*  取题/判题/结束/归档     │
│  ├─ 路由 + 视图过渡                          ├─ /api/exam/*      开考/答题/交卷/答题卡   │
│  ├─ runes 状态 + 轻量 query cache            ├─ /api/history/*   记录与归档              │
│  ├─ IndexedDB：草稿 / 待提交队列 / 预取队列   ├─ /api/supervision 监督关系                │
│  └─ fetch 封装（重试/超时/并发闸门）          ├─ /api/admin/*     用户/反馈/导入导出       │
│                                              └─ /api/health                                               │
└────────────────────────────────────────────────────────────────────────────────────────┘
                                   │
                                   ▼
                            D1 (schema 不变)
```

（对照实现，2026-11-04：图里的 `IndexedDB：草稿 / 待提交队列 / 预取队列` 和 `D1 (schema 不变)`
两句都不成立——草稿落在 `sessionStorage` / `localStorage`，没有 IndexedDB 与队列；D1 新增了
`user_scopes` 与 `users.session_version`。其余分层与「单 Worker 同源」与实现一致。）

**关键决策**

0. **后端以"最大性能"为目标，不为省迁移工作量妥协**：允许加索引/冗余列、允许绕过 ORM 与运行时校验、
   允许缓存与批处理；唯一约束是 D1 单库语义与现有 URL 兼容。详见 §2.5。
1. **单 Worker 同源**：Static Assets + Hono 在同一个 Worker，`/api/*` 走 Hono，其余走 SPA fallback。
   同源 → HttpOnly Cookie 会话可用，无 CORS、无预检、无 token 存储风险。
2. **SPA 而非 SSR**：登录后应用、无 SEO 需求；页面渲染成本转移到终端（手机的 CPU 是免费的，
   Worker 的 10ms 不是）。
3. **Svelte 5 runes**，不引状态库；只写一个 ~120 行的 router（需要控制过渡、预取、滚动恢复）。
4. **Hono + zod**：请求校验与响应类型同源，`shared/src/index.ts` 由 zod schema 推导类型，前端直接复用
   （设计稿写的 `shared/types.ts` / `shared/schema.ts` 最终合成了一个 `index.ts`）。


## 2.5 后端性能设计（性能优先）

### 现状基线（生产 D1 实测）

```
sqlite_master 里只有两个索引：users(code)、history(user_id, client_id)
```

意味着 `questions` 的筛选/计数、`review_schedule` 的到期查询、`practice_sessions` 的开放会话、
`history` 的错题与归档查询**全部在扫表**。300 题的库还撑得住，但这是当前最大的可优化项——
比"用哪个框架"影响更大。

### 目标（每请求）

| 指标 | 目标 | 现在（Python 版实测） |
| --- | --- | --- |
| CPU | ≤ 0.5 ms p95 | 3.3 ms（判题）/ 6–8 ms（页面） |
| D1 往返 | 写 ≤ 1 次；读 ≤ 2 次 | 判题 5–6 次串行 |
| 读行数 | 判题 ≤ 10；列表 ≤ 40 | 判题 4–7；题库页 330 |
| TTFB p95（同区域） | ≤ 60 ms | 冷启动 2–3 s，热 ~100 ms |
| 答案提交端到端 p95 | ≤ 250 ms | 400–800 ms（弱网更差） |

### 数据层

1. **索引（一次性）**——下面是**最终落地的 10 个**，与 `worker/db/schema.sql` 一一对应：
   ```sql
   CREATE INDEX IF NOT EXISTS idx_history_user_q     ON history(user_id, question_id);
   CREATE INDEX IF NOT EXISTS idx_history_user_time  ON history(user_id, timestamp);
   CREATE INDEX IF NOT EXISTS idx_history_session    ON history(session_id);
   CREATE UNIQUE INDEX IF NOT EXISTS idx_history_client ON history(user_id, client_id) WHERE client_id != '';  -- 提交幂等
   CREATE INDEX IF NOT EXISTS idx_review_due         ON review_schedule(user_id, due_date);
   CREATE INDEX IF NOT EXISTS idx_sessions_open      ON practice_sessions(user_id, ended_at);
   CREATE INDEX IF NOT EXISTS idx_questions_qtype    ON questions(qtype);
   CREATE INDEX IF NOT EXISTS idx_questions_module   ON questions(module);
   CREATE INDEX IF NOT EXISTS idx_feedback_open      ON question_feedback(status);
   CREATE INDEX IF NOT EXISTS idx_user_scopes_user   ON user_scopes(user_id);
   ```
   > **修正**：设计稿原列了 `idx_review_user_q(review_schedule.user_id, question_id)`，实际没建
   > （到期查询走 `idx_review_due` 就够，`review_schedule` 上 `(user_id, question_id)` 已是主键级唯一约束）；
   > 反过来多了三个设计稿里没有的：`idx_history_client`（`client_id` 幂等）、`idx_feedback_open`
   > （两者在 `0001`）、`idx_user_scopes_user`（随 `0002`）。写入成本可忽略，读行数与延迟直接下降一个量级。

2. ~~**冗余列（去扫描）**：`questions.playable INTEGER NOT NULL DEFAULT 1`……~~
   **（已废弃，2026-10-29 移除）**：该列曾用于把 `playable_row_count` 变成
   `COUNT(*) WHERE playable=1`，但「题目是否可练」改由管理员在后台维护、读路径不再按 payload 推导过滤，
   这一列既失去了写入方也失去了读取方，留着只会造成「表里有一列永远为 1」的误解。
   题库列表/练习取题/组卷统计现在直接查全表（300 题规模 + 索引足够）。

3. **批处理写**：判题落库合成一次 `db.batch()`：
   `INSERT history` + `UPDATE practice_sessions` + `DELETE option_orders` + `UPSERT review_schedule`
   → **1 次往返**，且天然原子（不再有"写了 history 没写复习计划"的中间态）。

4. **单语句能做的事不拆两条**：复习计划用 `INSERT ... ON CONFLICT DO UPDATE ... RETURNING`，
   由 SQL 完成 SM-2 的区间计算，省掉"先查再算再写"。

5. **只取需要的列**：判题只 `SELECT id,qtype,payload`；列表页不取 `payload`；
   禁止 `SELECT *` 进入热路径。

6. ~~**读副本**：对纯读接口使用 `db.withSession()`（D1 Sessions API）……~~
   **（未落地）**：全部查询直接走主库，没有 `withSession()`。单库单区域部署下这一点暂时无感，
   但换区域读写或接入只读副本前要补上。

### 缓存层级（按成本从低到高）

> **现状（2026-11-04）**：只有中间一层真正存在，而且是**范围缓存而不是题目缓存**——
> `worker/src/scope.ts` 用 `Map<userId, {at, modules}>` 缓存 30 s，写范围/改角色/删用户时主动失效。
> 其余四层（构建期快照、`ETag`、Cache API、显式 `Cache-Control`）都**没实现**，读请求直接回源 D1。
> 下表保留为设计意图，不要当成已生效的缓存策略来推理失效逻辑。

| 层 | 内容 | 失效 |
| --- | --- | --- |
| **构建期快照**（未实现） | 题量、题型分布、模块分布 | 随部署（`BANK_VERSION` 常量） |
| **isolate 内存缓存**（已实现，仅范围） | `user_scopes` 解析结果，30 s | 写操作主动清 |
| **HTTP 缓存**（未实现） | `GET /api/questions`、`/api/dashboard` 带 `ETag` | 304 + 写后客户端失效 |
| **Cache API**（未实现） | 按 `user:{id}:{version}` 缓存整页 JSON，5 s | 写操作 bump 用户版本号 |
| **D1** | 其余（当前全部读都走这里） | — |

题库只有 300 题，**即使不做前两层，单次查询也在毫秒级**；KV 在这里没有优势（多一次网络），不引入。

### 会话：不查库

Cookie 内携带 `{uid, role, exp, v}`（HMAC-SHA256 签名，WebCrypto 验证 ~10µs），`v` 是会话版本号。
热读接口直接用 Cookie 里的 `uid/role`，**不再每请求 `SELECT * FROM users`**；`/api/auth/me` 才读库。
版本撤销不是设计稿里的 `authVersion`，而是 **`users.session_version`**：重置密码、改角色、删用户时递增，
写请求在中间件比对 Cookie 的 `v`，不一致返回 `session_revoked`（迁移 `0003`，见 CODE_REVIEW #3）。
读请求不比对版本——所以撤权后最坏情况要等下一次写操作才被踢出，这是已知取舍。

### 框架与校验

- **Hono 只保留必要中间件**：不用 `cors`、`logger`、`etag` 全站挂载；CSRF 检查内联（比对 `Origin`）。
- **运行时校验分级**：热路径（answer/batch/login）手写 20 行校验（比 zod 快 5–10 倍）；
  冷路径（admin/import/edit）用 zod。类型仍由 zod schema `z.infer` 产出，**类型安全不降级**。
- **不做 ORM**：直接 `db.prepare(sql).bind(...)`，SQL 与索引一起审。

### 响应与传输

- 热接口用 `Response.json`（V8 的快速路径），不二次序列化；大列表（>200 项）才考虑预拼字符串。
- 让 Cloudflare 自动压缩；显式设置 `Cache-Control`/`ETag`。
- 加 `Server-Timing: d1;dur=.., cpu;dur=..`，线上可观测。

### 可观测与压测

- `wrangler tail` 采集 CPU 时间；`Server-Timing` 采样 D1 耗时；
- 扩展 `bench/`：miniflare + 真实 schema + 300 题，跑 `/api/answer`、`/api/practice/batch`、
  `/api/questions` 的 p50/p95 与每次请求的 D1 往返数、读行数，作为 CI 卡口；
- 预算回归即阻断合并。

### 明确不做的

- 不引 ORM / 查询构建器；
- 不在热路径跑 zod；
- 不为"迁移省事"保留 `SELECT *` 或逐条查询；
- 不引 KV/DO（在 300 题规模下没有收益，反而多一跳）。

## 3. 目录结构

```
web/                          # 新前端（Svelte 5 + Vite）
  index.html
  src/
    main.ts
    router.ts                 # 120 行：pushState 去重、滚动恢复、过渡
    lib/
      api.ts                  # fetch 封装：超时、重试、并发闸门、错误归一
      cache.ts                # stale-while-revalidate 的轻量缓存
      session.ts              # 会话 store（runes）
      offline.ts              # IndexedDB 队列 + online 事件 flush
      prefetch.ts             # 下一题预取、列表 hover 预取
    routes/
      Login.svelte  Register.svelte
      Dashboard.svelte
      Questions.svelte  Question.svelte
      Modes.svelte  Exam.svelte  ExamResult.svelte
      History.svelte  Archive.svelte
      Supervision.svelte
      AdminUsers.svelte  AdminFeedback.svelte
      Import.svelte  Edit.svelte
    components/
      Shell.svelte  Sidebar.svelte  Dock.svelte  Topbar.svelte
      QuestionCard.svelte  OptionList.svelte  Feedback.svelte
      Pagination.svelte  FilterBar.svelte  Skeleton.svelte
      Toast.svelte  Icon.svelte
  public/                     # 构建产物（含 favicon、manifest）

worker/                       # 新后端（Hono）
  src/
    index.ts                  # 入口：assets + api 分发、中间件顺序
    session.ts                # HMAC-SHA256 签名 Cookie（WebCrypto）
    db.ts                     # D1 访问层（prepare/bind/first/all）
    domain/
      grade.ts                # 判题（含三态）
      review.ts               # SM-2 复习调度
      filters.ts              # 搜索/筛选/分页 SQL 组装
      answerText.ts           # answer_text / duration 过滤器等价实现
    routes/
      auth.ts dashboard.ts questions.ts practice.ts exam.ts
      history.ts supervision.ts admin.ts
    schema/ (zod)             # 请求/响应契约
    test/                     # vitest + miniflare（D1）
```

## 4. 端点映射（46 个页面端点 + 3 个 JSON 接口）

> **实际目录与上图有出入（2026-11-04）**：没有 `cache.ts` / `offline.ts` / `prefetch.ts`；
> 路由文件是 `router.svelte.ts`，会话在 `lib/session.svelte.ts`，另有 `lib/motion.ts`（动效原语）、
> `lib/format.ts`（模式名/时间/答案字母）、`lib/progress.svelte.ts`（顺序练习进度）。
> worker 侧没有 `domain/filters.ts` / `domain/answerText.ts`，筛选 SQL 内联在 `routes/*.ts`；
> 判题与复习在 `worker/src/domain.ts`，题目文件归一化在 `worker/src/domain/questionFile.ts`；
> 另有 `scope.ts`（范围过滤）、`guard.ts`（会话守卫）、`cors.ts`（CORS/CSRF/Content-Type）、
> `passwords.ts`（PBKDF2）。样式是五层：`tokens → base → app → motion → mobile`。

页面端点不再返回 HTML，改为 `/api/*` 数据接口；下表按领域分组。

| 现有端点 | 新接口 | 备注 |
| --- | --- | --- |
| `GET /login` `POST /login` `POST /register` | `POST /api/auth/login` `POST /api/auth/register` `GET /api/auth/me` | 登录页由 SPA 渲染 |
| `GET /logout` | `POST /api/auth/logout` | 只允许 POST，防 CSRF |
| `GET /` `GET /statistics` | `GET /api/dashboard` | 一次返回统计 + 待复习 + 最近考试 |
| `GET /questions` | `GET /api/questions?search&type&module&difficulty&page&scope` | 列表 + 分页元信息 |
| `GET /question/{qid}` `GET /sequential/{qid}` | `GET /api/practice/question?mode&qid` | 服务端仍渲染首题？不，SPA 直接取 JSON |
| `POST /question/{qid}`（作答） | `POST /api/practice/answer` | 已有，保留 `client_id` 幂等 |
| `GET /practice/{mode}` | `POST /api/practice/start` | 返回会话 id + 首题 |
| `POST /practice/end` | `POST /api/practice/end` | 已有 `/api/session/end` |
| `GET /favorites` `GET /wrong` | `GET /api/questions?scope=favorites|wrong` | 复用列表接口 |
| `POST /favorite/{qid}` `POST /unfavorite/{qid}` | `POST /api/questions/{qid}/favorite` `DELETE ...` | 乐观更新 |
| `POST /update_tag/{qid}` | `PATCH /api/questions/{qid}/tag` | |
| `POST /question/{qid}/feedback` | `POST /api/questions/{qid}/feedback` | |
| `GET /history` `GET /history/session/{sid}` | `GET /api/history` `GET /api/history/{sid}` | |
| `GET /modes` | `GET /api/modes` | 模式 + 模块计数 |
| `POST /start_exam` `POST /start_timed_mode` | `POST /api/exam/start` | 返回试卷与截止时间 |
| `GET /exam` `GET /exam/{id}` | `GET /api/exam/current` `GET /api/exam/{id}` | 答题卡一次取全 |
| 交卷 | `POST /api/exam/{id}/submit` | 服务端判分（防作弊） |
| `GET /supervision` 等 6 个 | `/api/supervision/*` | 请求/确认/拒绝/解绑/换码 |
| `/admin/*` 7 个 | `/api/admin/*` | 用户增删改密、反馈处理 |
| `GET /questions/import` `POST ...` `GET /questions/export` | `/api/admin/import` `/export` | 解析 CSV/JSON 放服务端 |
| `GET /questions/new` `GET/POST /questions/{qid}/edit` | `/api/admin/questions/*` | |
| `GET /learners/{uid}` `/history` `/wrong` | `GET /api/learners/{uid}/*` | 监督员视角 |
| `GET /api/practice/batch` `POST /api/answer` `POST /api/session/end` | 原样保留 | 引擎已在用 |

## 5. 页面 → 组件映射（体验重点）

| 页面 | Svelte 路由 | 体验要点 |
| --- | --- | --- |
| 登录/注册 | `/login` `/register` | 免刷新校验、错误就地提示、自动聚焦、密码可见切换 |
| 概览 | `/` | 骨架屏 → 数据；数字滚动动画（reduced-motion 关闭） |
| 题库 | `/questions` | 筛选即时生效（防抖 200ms）、虚拟滚动（>200 条）、批量收藏 |
| 做题 | `/practice/:mode/:qid?` | **核心**：题面预取、选择即高亮、逐题解析展开、收藏与题目反馈（左右滑动切题与离线队列未实现） |
| 模式 | `/modes` | 卡片按压反馈、模块列表懒加载 |
| 考试 | `/exam/:id` | 倒计时（页面隐藏不丢时）、答题卡、交卷确认 |
| 历史 | `/history` | 练习归档 + 答题足迹，分页而非无限滚动 |
| 监督/管理 | `/supervision` `/admin/*` | 表格窄屏堆叠成卡片、危险操作二次确认 |

> 对照实现：题库没有虚拟滚动（300 题直接分页），做题页没有左右滑动切题（2026-11-03 已移除相关残留），
> 考试草稿写 `localStorage` 而非自动保存到服务端。

## 6. 状态与数据流

> 对照实现（2026-11-04）：下面 5 条里只有会话与乐观更新成立，另外 3 条按实际改写。

- **会话**：`GET /api/auth/me` 一次；失败统一跳 `/login`。会话存在 `web/src/lib/session.svelte.ts`。
- **缓存**：~~`cache.ts` 提供 `query(key, fetcher, { ttl })`~~ **没有查询缓存**——没有 `cache.ts`，
  路由切换/回到列表都会重新请求。页面级数据各自 `$state` 持有，靠 `router.routeId` 重挂载刷新。
- **做题状态**：~~显式状态机~~ 是 `Practice.svelte` 内的局部状态（`loading → answering → graded`），
  没有独立状态机模块，也没有 `engine.js` 迁移层。
- **草稿**：`sessionStorage`（练习：按模块+题型分键）与 `localStorage`（考试：`start_time` 等）。
  刷新/切页不丢，**不是** IndexedDB，也没有节流写入。
- **乐观更新**：收藏是「先改本地 → 失败回滚」；答案提交不是乐观更新，等接口返回后才渲染解析。
- **请求封装**：`api.ts` 只做 8 s 超时（`AbortController`）、`credentials: include`、错误码→中文；
  **没有重试、没有并发闸门**。

## 7. 弱网与离线（把 engine.js 的逻辑升级为模块）

> **本节整体未实现（2026-11-04）**：没有 `offline.ts`、没有 IndexedDB 队列、没有 `online` 重放、
> 没有离线提示条，也没有 `Save-Data` 降级。只有第 1 条的「预取后 2 题」按 `count=2` 落地了
> （但无并发闸门与弱网判断）。保留原文作为**待做清单**，不要当成现有行为。

1. **预取**（部分落实）：进入做题页即预取后 2 题（`/api/practice/batch`，count=2）。
   `navigator.connection.saveData` / 2g 关闭预取——未实现。
2. **提交**（未实现）：`client_id`（UUID）随请求走这条**服务端**已具备（唯一索引 + 15 s 窗口去重，
   见 `idx_history_client`）；但客户端超时后**不会**入队、不会重放——超时就是失败，用户看到错误提示。
3. **失败重试**（未实现）：`api.ts` 无重试与退避。
4. **切题**：优先本地队列 → 批量 → 单题的三级降级不存在，直接走 `/api/practice/batch` 或单题接口。
5. **提示**：没有离线状态条。

> 结论：**App 断网可用仅限「已加载页面的静态资源」**，答题与提交都需要在线。若要做离线，
> 这里是最小改动点：加 `offline.ts` + 提交队列 + `online` 重放，服务端幂等已经就位，不用改。

## 8. 性能预算（CI 卡口）

> **现状（2026-11-04）**：真正跑在 `npm run check` 里的只有两项——`bench/grade.ts` 的**进程内判题**
> 耗时（≤0.5 ms/op）与 `bench/size.ts` 的**首包/分包体积**。D1 往返数、读行数、API p95、
> 线上 RUM 都**没有度量**（`Server-Timing` 未实现）。下表前两行是「想守的预算」，不是「已守的预算」。

| 项 | 预算 | 检查 | 实际 |
| --- | --- | --- | --- |
| 判题 CPU/op（p95） | ≤ 0.5 ms | `bench/grade.ts` | ✅ 已卡口（实测约 2 µs/op） |
| D1 往返/请求 | 写 ≤1，读 ≤2 | 基准里断言 | ❌ 未度量（判题为单次 `db.batch()`，靠代码评审保证） |
| 读行/请求 | 判题 ≤10，列表 ≤40 | 基准里断言 | ❌ 未度量 |
| 首包 JS（gzip） | ≤ 120 KB | `bench/size.ts` | ✅ 已卡口（当前约 19.4 KB） |
| 单路由 chunk | ≤ 40 KB | 同上 | ✅ 已卡口 |
| 首屏 CSS | ≤ 30 KB | 统计 | ❌ 未单列 |
| API p95（同区域） | ≤ 120 ms | 线上 RUM | ❌ 未接入 |
| 答案提交 p95 | ≤ 400 ms | 同上 | ❌ 未接入 |

路由级 `import()` 拆分：`/admin/*`、`/exam/*`、`/import` 独立 chunk。

## 9. 迁移阶段（8.5 周，含性能硬化）

| 阶段 | 周期 | 交付 | 验收 |
| --- | --- | --- | --- |
| **P0 契约冻结** | 0.5 周 | `shared/schema.ts`（zod）；46 端点请求/响应样例；双跑对比脚本 | 每个端点有 1 组 golden JSON |
| **P1 Hono 全量 API** | 2 周 | `worker/` 完成全部端点 + 会话 + D1 层 | 147 个原用例在 vitest+miniflare 下通过；与 Python 响应逐字段一致 |
| **P1.5 性能基座** | 0.5 周 | 索引迁移（最终 10 个）、批处理写、Cookie 携带身份、范围缓存 | 判题 1 次 D1 往返；题库页读行 330 → ≤5；p95 进预算 |
| **P2 Svelte 骨架** | 1 周 | Shell/路由/会话/登录/概览/题库列表 | 只读页面可用，Lighthouse 移动端 ≥ 90 |
| **P3 做题核心** | 1.5 周 | 做题页 + 预取 + 草稿（**离线队列未交付**） | 断网可答 5 题、恢复自动补交；p95 ≤ 400ms |
| **P4 考试与记录** | 1 周 | 考试、历史、收藏/错题、模式页 | 考试倒计时刷新不丢、交卷幂等 |
| **P5 监督与管理** | 1 周 | 监督、用户管理、反馈、导入导出、编辑 | 权限矩阵用例全绿 |
| **P6 打磨与切换** | 1 周 | e2e（AVD + 桌面）、性能预算、灰度、回滚演练 | 双端 e2e 通过；灰度 10%→100% |
| **P7 性能硬化** | 0.5 周 | Cache API/ETag、读副本、`Server-Timing`、基准卡口 | CPU/读行/往返三项全绿并写进 CI |

**并行策略**：P1 与 P2 可由两人并行；单人串行约 **8.5 周**（增加 P1.5 + P7 的性能工作）。

**性能门禁**：P1.5 之后、P3 之前各设一道——判题 p95 ≤ 250ms 且 1 次 D1 往返，否则不允许进入前端联调。

> 对照实现（2026-11-04）：「147 个原用例对拍」**没有发生**，实际是 `worker/test` 里 21 条集成测试
> （workerd + 真实 D1）；P7 的 Cache API / ETag / 读副本 / `Server-Timing` **整段未做**；
> P6 的 e2e 与灰度也未建立。P0–P5 的交付内容基本都落地了。

## 10. 切换与回滚

1. 新 Worker 部署到 `preview.example.com`，与生产共用 D1（只读校验阶段）；
2. 灰度：自定义域按 10% → 50% → 100% 切流（Cloudflare 分流量或 DNS 双记录）；
3. 旧 Python Worker 保留 2 周，随时 `wrangler rollback`；
4. 会话：新 Cookie 用 HMAC-SHA256，旧会话不兼容 → 首次访问需重登（可接受）；
   如需平滑，P1 阶段同时接受旧格式 2 周。
5. 数据库：~~schema 不变；新 Worker 不做 DDL~~ **（已改）**——schema 动过三次：`0001_init.sql`（建表 + 9 个索引）、
   `0002_user_scopes.sql`（范围表 + 第 10 个索引）、`0003_session_version.sql`（会话版本列）。没有 `worker/src/migrate.ts`，
   迁移靠 `npx wrangler d1 migrations apply <db> --remote` 手跑；`db/schema.sql` 只服务于本地初始化。

## 11. 测试策略

> **实际执行情况（2026-11-04）**：下面四条只落地了第一条的「一部分」。
> 真正存在的是 `worker/test` 里的 21 条集成测试（vitest + workerd + 真实 D1），覆盖判题、复习调度、
> 范围过滤、会话/撤销、API 契约、导入导出、权限；147 个场景没有逐条翻译，双跑脚本与 e2e 都没建立，
> `bench/run.ts` 也不存在（只有 `bench/grade.ts` 与 `bench/size.ts`）。

- **契约测试**（部分）：21 条集成测试，而非 147 条逐条对拍；同一份 fixture 断言与 Python 版本相同；
- **双跑对比**（未建立）：P0 设想对同一请求分别打旧/新实现 diff JSON，实际没写这个脚本；
- **e2e**（未建立）：Playwright + AVD 的方案没落地，界面靠人工截图复核（`docs/ui-ux-audit.md`）；
- **性能**（部分）：`bench/grade.ts` 做进程内判题微基准、`bench/size.ts` 卡体积；没有 API 级基准。

## 12. 风险与对策

| 风险 | 影响 | 对策 |
| --- | --- | --- |
| 模板语义丢失（answer_text 排序、duration 文案） | 判题展示错 | 先写单元测试再移植，用现有 147 用例对拍 |
| 时区/日期（复习调度用本地日） | 到期日错 | 固定时区注入，日期用例覆盖跨日 |
| 首包过大 | 弱网首屏慢 | 预算卡口 + 路由拆分 + 图标内联 |
| iOS WebView 兼容 | 布局错位 | AVD + 真机验证；用 `svh/dvh` 与 `env()` |
| 考试计时被切后台 | 时间不准 | 以服务端截止时间 + `performance.now()` 校正 |
| 灰度期数据双写 | 统计重复 | 只让新实现写库，旧实现只读校验 |

## 13. 与现有资产的关系

> **更正（2026-11-04）**：设计稿说「D1 表结构不动」，实际新增了 `user_scopes` 表与
> `users.session_version` 列（迁移 `0002` / `0003`），`questions.playable` 冗余列引入后又移除。
> 「复用 `engine.js` 的预取/离线策略」也只做了一半：预取照做，离线策略没有落地。

- **改动**：D1 新增 `user_scopes` 表、`users.session_version` 列（索引随迁移一起加）；
- **不动**：Capacitor 壳（远程 URL 不变）、`static/` 设计令牌（已提取为 `web/src/styles/tokens.css`）、`bench/` 基准；
- **复用**：`engine.js` 的预取策略 → `Practice.svelte` 的 batch 预取（离线队列未复用）；
- **废弃**：Jinja 模板、HTMX、`webcore.py` 的模板/过滤器层（逻辑移植到 TS）；
- **保留 2 周**：旧 Python Worker 作为回滚目标。

## 14. 首个里程碑建议

先做 **P0 + P2 的骨架**（1.5 周）：契约冻结 + Svelte Shell/登录/题库列表跑在 preview 上，
用真实网络和设备验证"首屏 2.5s、切换 100ms"是否成立。这两个数字达标，再投入 P3 的核心做题流程；
不达标就先解决包体与渲染，而不是继续写页面。