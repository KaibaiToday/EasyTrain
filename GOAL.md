# 工作目标

把 EasyTrain 重建成 **Svelte 5 + Hono（TypeScript）前后端分离** 应用：
后端以**最大化性能**为目标（不为迁移省事妥协），前端以**终端体验接近原生 App**为目标。

> **文档状态（2026-11-04 校验）**：本文是立项时写下的「要做成什么样」，**不是实现现状**。
> 进度、偏差与被放弃的取舍一律记在 [PLAN.md](PLAN.md) 的「0. 当前状态」与「5. 变更记录」；
> 本文与代码冲突时，以 PLAN.md 和代码为准。下文凡与现状不符处均已就地标注「现状」。

## 1. 后端性能目标（硬指标）

| 指标 | 目标 | 旧版（Python Worker 实测） |
| --- | --- | --- |
| 单请求 CPU（p95） | **≤ 0.5 ms** | 3.3 ms 判题 / 6–8 ms 页面 |
| D1 往返/请求 | 写 **≤ 1**，读 ≤ 2 | 判题 5–6 次串行 |
| 读行/请求 | 判题 ≤ 10，列表 ≤ 40 | 判题 4–7，题库页 330 |
| TTFB（同区域，p95） | ≤ 60 ms | 冷启动 2–3 s |
| 提交答案端到端（p95） | ≤ 250 ms | 400–800 ms |

达成手段（详见 `docs/migration-svelte-hono.md` §2.5）：

- 10 个索引消除全表扫描（原方案含 `questions.playable` 冗余列，该列已于 2026-10-29 移除，见 PLAN 变更记录）；
- 判题落库合并为一次 `db.batch()`（1 次往返、天然原子）；
- Cookie 携带 `{uid, role, exp, v}`，热读接口不查 `users`；
- 构建期快照 + isolate LRU + ETag 三级缓存；
- 热路径手写校验，zod 只用于冷路径与类型推导；
- 不做 ORM，SQL 与索引一起审。

**现状（2026-11-04）**：判题单次 `db.batch()`、Cookie 身份、热路径手写校验、无 ORM 都已落地；
三级缓存**只有中间一层**——`worker/src/scope.ts` 的 30 s isolate 范围缓存。构建期快照、ETag/Cache API、
`Server-Timing`、D1 读副本（`withSession()`）均未实现，读路径直接查主库。300 题规模下这一层缺口
目前不构成瓶颈，但**不要**把上面这段当成已完成的性能设计来引用。

## 2. 终端体验目标（可验收）

| 指标 | 目标 |
| --- | --- |
| 首屏 LCP（4G 冷缓存） | ≤ 2.5 s，首包 JS ≤ 120 KB gzip |
| 路由切换 | ≤ 100 ms 出内容（骨架不算） |
| 提交 → 出解析 | 本地缓存 ≤ 150 ms；网络 p95 ≤ 400 ms |
| 离线 | 可继续答题，恢复后自动补交，不重复不丢 |
| 交互 | INP ≤ 200 ms；60 fps；尊重 `prefers-reduced-motion` |
| 弱网 | Save-Data/2G 自动关闭预取与动画 |

原定体验手段（对照现状见下段）：骨架屏、乐观更新、题目预取、IndexedDB 草稿与待提交队列、状态机驱动的做题流程。

**现状（2026-11-04）**：骨架屏、题目预取（`/api/practice/batch`，count=2）、路由级分包与预取、
`sessionStorage` / `localStorage` 草稿都已落地。**「离线」这一行未达成**——没有 IndexedDB、没有待提交
队列、没有 `online` 事件重放，断网提交会直接失败；`Save-Data` 降级也未实现。做题流程不是显式状态机，
而是 `Practice.svelte` 内的局部状态。详见 PLAN.md「0. 当前状态」。

## 3. 约束

- **单 Worker 同源**：Static Assets + `/api/*`，HttpOnly Cookie 会话，无 CORS；
- **D1 schema 兼容**：只加索引与冗余列，不改表语义（*实际*：新增了 `user_scopes` 表、
  给 `users` 加了 `session_version`，并短暂引入过 `questions.playable` 后又删除——
  「不改表语义」成立，但「只加索引与冗余列」不成立）；
- **Free 计划可承载**：任何单请求都必须在 10 ms CPU 内，且留足余量；
- **Capacitor 壳不变**：远程 URL 不变，App 自动受益；
- **不引入 Service Worker 整站缓存**（沿用既有约束）。

## 4. 非目标

- 不做 SSR/SEO（登录后应用）；
- 不引 ORM、KV、Durable Objects（300 题规模无收益）；
- 不在热路径跑 zod 校验；
- 不保留旧 Jinja 模板兼容层。

## 5. 验收方式

> **现状（2026-11-04）**：只有第 1、2 条有对应实践——`worker/test` 21 条集成测试（workerd + 真实 D1）与
> `bench/` 两项预算跑在 `npm run check` 里（第 1 条的「147 场景对拍」并没有做）。第 3 条 **Playwright e2e
> 尚未建立**（仓库内无 `e2e/` 与 `playwright.config`，界面验收靠人工截图复核，见 `docs/ui-ux-audit.md`）；
> 第 4 条线上 RUM 未接入。

1. `worker/test`：21 条集成测试（workerd + 真实 D1）+ 判题/会话单测全绿；
   ~~与旧版 147 个场景对拍~~ **未建立**——旧 Flask 版的 147 个场景没有逐条移植成契约测试；
2. `bench/`：判题耗时与产物体积两项预算，回归即阻断合并（D1 往返/读行未度量，见
   `docs/migration-svelte-hono.md` §8 的实际列）；
3. Playwright e2e（AVD 1080×2340 + 桌面）：登录、答题、断网、考试、管理；
4. 线上 RUM：LCP / INP / 提交 p95 采样本周中位数。
