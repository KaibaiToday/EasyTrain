# EasyTrain

一个自托管的题库与刷题工具：**整理题库 → 按模块练习 → 组卷考试 → 回顾错题与进度**。
Svelte 5 前端 + Hono / Cloudflare Workers 后端 + D1 数据库，单 Worker 同源部署；
同一套页面再套一层 Capacitor 壳，就是能从 APK 内离线打开首屏、支持自动更新的 Android 应用。

- 设计规范：[视觉设计规范](docs/visual-design-spec.html) · [移动端视觉规范](docs/mobile-design-spec.html) · [题面富文本](docs/rich-text-visual-spec.html)
- 许可证：[MIT](LICENSE) ｜ 第三方组件与衍生来源：[THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md)

## 功能

| 模块 | 说明 |
| --- | --- |
| 题库 | 题目列表 / 详情 / 收藏 / 标签，**按模块授权**，默认最小可见 |
| 练习 | 随机 / 顺序 / 错题 / 收藏 / 到期复习五种模式，可按模块多选；单题焦点、逐项解析、下一题预取 |
| 考试 | 组卷（按模块与题量）、倒计时、答题卡、交卷判分、答卷回顾 |
| 错题与记录 | 错题本、练习归档、归档详情与答题足迹 |
| 导入导出 | JSON 题库导入（校验预览 → 确认写入，支持按题号覆盖），整库导出 |
| 统计 | 概览聚合：正确率、连续天数、模块掌握度 |
| 权限 | 学员 / 监督者 / 管理员；模块范围（`user_scopes`）、监督申请与反馈处理 |

## 技术栈

| 层 | 选型 |
| --- | --- |
| 前端 | Svelte 5（runes）+ Vite 7，手写 CSS 令牌体系，无 UI 框架 |
| 后端 | Hono 4 on Cloudflare Workers，Zod 校验，签名 Cookie 会话 |
| 数据 | Cloudflare D1（SQLite），迁移文件在 `worker/migrations/` |
| 图片 | 可选 Cloudflare R2 绑定；管理员上传、本站固定链接读取 |
| 契约 | `shared/` 用 Zod 定义请求/响应，前后端引用同一份类型 |
| 原生壳 | Capacitor 7（Android），返回键 → WebView 历史栈，启动自检更新 |

## 目录

```text
shared/   Zod 契约与共享类型（前后端同源）
worker/   Hono API + D1 + 会话；wrangler 配置与迁移
web/      Svelte 5 SPA；styles/ 五层样式（tokens → base → app → motion → mobile）
mobile/   Capacitor Android 壳 + 发版脚本（详见 mobile/README.md）
bench/    判题微基准与产物体积预算
docs/     设计规范、迁移方案与审查记录
```

## 快速开始

前置：Node.js ≥ 20、npm 10+。

```bash
npm install               # Windows 上若 esbuild postinstall 报 EPERM/EBUSY，改用 npm install --ignore-scripts
npm run config:init -w worker   # 从模板生成 worker/wrangler.jsonc（不入库），填 Worker 名与 D1 库名 / ID
# 仍缺一项：在 worker/ 下新建 .dev.vars，写入 SECRET_KEY=<随机字符串>（会话签名用）
npm run dev               # 构建 SPA → wrangler dev（http://127.0.0.1:8787）
```

首次运行需要建表与灌数据（本地 D1）：

```bash
cd worker
npx wrangler d1 execute <你的 database_name> --local --file=db/schema.sql
npx wrangler d1 execute <你的 database_name> --local --file=db/seed.sql   # 300 道示例题 + 演示账号
```

演示账号：`admin` / `learner`，密码均为 `practice123`
（仅用于本地与演示环境，上线前请改掉）。

只调前端时可以 `npm run dev -w web`（Vite 5173，`/api` 代理到 8787）。

## 常用脚本

| 命令 | 作用 |
| --- | --- |
| `npm run dev` | 构建前端 + 启动 Worker 本地服务 |
| `npm run build` | 构建 SPA 到 `web/dist` |
| `npm test` | Worker 单测 + 集成测试（Vitest + workerd + 真实 D1，89 条） |
| `npm run typecheck` | `tsc --noEmit`（worker）+ `svelte-check`（web） |
| `npm run bench` | 判题热路径微基准 |
| `npm run size` | 产物体积与预算比对 |
| `npm run rich` | 扫 `web/src` 里题面字段的裸插值（漏改 `<RichText>` / `plainRich()` 会失败） |
| `npm run check` | 以上五项全跑，CI 跑的就是它 |

## 部署

**Web + API**（静态资源与 `/api/*` 同一个 Worker）：

```bash
npm run build -w web
npm run deploy -w worker             # 先校验 wrangler.jsonc 占位符已填，再 wrangler deploy
# 首次部署前：cd worker && npx wrangler secret put SECRET_KEY
```

`worker/wrangler.jsonc` 配了自定义域、D1 绑定与 `APP_VERSION`；
`assets.run_worker_first` 只让 `/api/*` 进 Worker，其余交给静态资源 + SPA fallback。

**R2 图片（可选）**：在 `worker/wrangler.jsonc` 配置 `MEDIA_BUCKET` R2 绑定，即可在题目编辑页上传图片，或在 JSON 的 `resources` 中内嵌 base64 图片并通过 `[!image:resource:资源名]` 自动导入。直接绑定已有桶，无需 R2/S3 密钥或公开桶。图片链接可公开访问；详细配置、大小限制与清理说明见 [R2 题目图片存储](docs/r2-storage.md)。

**存量数据库升级**（老库必须先跑，否则「按模块授权」与「会话撤销」不生效）：

```bash
cd worker
npx wrangler d1 migrations apply <你的 database_name> --remote
```

迁移顺序固定为 `0001_init` → `0002_user_scopes`（范围表）→ `0003_session_version`（会话版本列）。
都靠 wrangler 的 `d1_migrations` 表记录执行状态，**不要手工重复跑**：`0003` 是 `ALTER TABLE ... ADD COLUMN`，
再执行一次会因为列已存在而报错（此时说明它早就跑过了，忽略即可）。
本地想重建则直接用 `db/schema.sql`（已包含全部列与 10 个索引，不需要逐条跑迁移）。

**Android**（签名 APK + 自动更新）：

```powershell
cd mobile
.\scripts\release-apk.ps1 -Bump minor -Notes "本次更新说明"
```

一条命令完成：升版本（`mobile/version.properties` 是唯一版本源）→ 构建 → 签名打包 →
计算 MD5 → 生成 `/download/app-latest.json` 与安装包 → 随静态资源上传 → 回读线上清单核对。
App 启动时比对清单里的 `versionCode`，下载并**校验 MD5** 后交给系统安装器。
工具链要求、签名与更新协议见 [mobile/README.md](mobile/README.md)。

## 质量门槛

`npm run check` 必须全绿（CI 配置：`.github/workflows/ci.yml`）。体积与性能预算定义在
`bench/size.ts` / `bench/grade.ts`，任何一项超预算都会让检查失败——
改样式或加依赖时先跑一遍，别让预算变成摆设。

## 权限模型（一句话版）

新用户 `user_scopes` 里没有行 = **看不到任何题目**；有行 = 只能看这些模块；
行里出现 `*` = 全部模块（含以后新增）；管理员不受限。
题库列表、详情、刷题、组卷、统计都走 `worker/src/scope.ts` 同一套过滤（isolate 内缓存 30 s）。

练习者可以用监督码发起监督请求，双方同意后建立一条有方向的监督关系。被监督人可以申请解除，
监督人同意后才解除。监督人也可以直接解除自己负责的关系。管理员退出监督审批流程。
部署前应用 [监督关系迁移](worker/migrations/0004_peer_supervision.sql)。迁移会保留已生效的关系，
关闭旧待办，并将原监督员账号转为练习者。

> 例外：`user_scopes` 查询抛错时 `scope.ts` 会**兜底放行**（按「不受限」处理），避免迁移未跑时整站 500。
> 这是 CODE_REVIEW #2「失败开放」的已知取舍，不是笔误；要改成失败关闭，改 `scope.ts` 的 `catch` 分支。

## 已知限制（有意保留，不是待修 bug）

| 限制 | 说明 |
| --- | --- |
| 无离线队列 | 草稿存在 `sessionStorage` / `localStorage`，刷新不丢；断网提交会失败，不会自动补交 |
| 无 e2e | 质量门禁是 `npm run check`（typecheck + 单测/集成 + 基准 + 体积 + 题面渲染守卫），界面靠人工截图复核 |
| 考试页填空题不可作答 | 只支持单选/多选；填空题在练习页可作答 |
| 未交卷可取答案 | `GET /api/exam/:id` 未按 `completed` 裁剪答案字段，前端只是不展示 |
| 管理员角色由部署方维护 | 用户管理接口只能创建练习者账号，管理员角色由部署方在 D1 维护 |

逐条依据、影响与「暂不解决」的理由见 [CODE_REVIEW.md](CODE_REVIEW.md)。

## 部署方私有配置

Worker 名、D1 库名与 ID、自定义域都是部署方自己的资源，仓库里只放模板：

| 文件 | 是否入库 | 说明 |
| --- | --- | --- |
| `worker/wrangler.example.jsonc` | 是 | 模板，占位符写成 `<your-worker-name>` 这样 |
| `worker/wrangler.jsonc` | 否 | 本地实际配置，`npm run config:init -w worker` 从模板生成后手填 |
| `worker/wrangler.test.jsonc` | 是 | 单测专用假配置（假库名 + 全零 UUID），`npm test` 不依赖任何真实资源 |

自定义域在 Cloudflare 控制台绑定（Workers → 目标 Worker → Settings → Domains & Routes），
`wrangler deploy` 前会先跑 `ensure-config.mjs --strict`，占位符没填就直接失败，避免误部署。

## 历史遗留
- **会话 Cookie**：`em_session` → `et_session`，升级后所有已登录用户需要重新登录一次。

## 文档

- [GOAL.md](GOAL.md) — 项目目标与范围（**立项意图**，含「现状」注记，不是实现进度）
- [PLAN.md](PLAN.md) — 实施计划、**当前状态与已知偏差**、变更记录
- [CODE_REVIEW.md](CODE_REVIEW.md) — 安全与体验审查，逐项标注「已修复 / 暂不解决」及理由
- [docs/visual-design-spec.html](docs/visual-design-spec.html) — 视觉设计规范（桌面）
- [docs/mobile-design-spec.html](docs/mobile-design-spec.html) — 移动端视觉规范（≤767px）
- [docs/design-tokens.css](docs/design-tokens.css) — 设计稿令牌参考值；**落地以 `web/src/styles/tokens.css` 为准**
- [docs/migration-svelte-hono.md](docs/migration-svelte-hono.md) — 从 Flask 版迁移到 Svelte + Hono 的设计稿
- [docs/question-authoring-guide.md](docs/question-authoring-guide.md) — JSON 出题、resources 图片打包、识图题审核与重试规范
- [docs/r2-storage.md](docs/r2-storage.md) — R2 绑定、上传与资源导入格式
- [docs/r2-online-verification-2026-11-28.md](docs/r2-online-verification-2026-11-28.md) — 20 道药材辨认题的线上验收记录
- [docs/image-embed-options.md](docs/image-embed-options.md) — 题面嵌图的五个可选方案（**方案 A 已实施**）
- [docs/math-render-options.md](docs/math-render-options.md) — 题面公式渲染的轻量方案（**已选方案 B：Temml → MathML**）
- [docs/math-authoring-guide.md](docs/math-authoring-guide.md) — 公式撰写规范：`$…$` 写法、转义陷阱、导入格式、审稿清单
- [docs/rich-text-visual-spec.html](docs/rich-text-visual-spec.html) — 题面富文本视觉规范：缩略图尺寸阶梯、公式两档字号、看图器、出题预览
- [docs/rich-text-work-plan.md](docs/rich-text-work-plan.md) — 图片 + 公式的实施工作计划与进度（P0–P3 已完成，剩余真机验收）
- [docs/ui-ux-audit.md](docs/ui-ux-audit.md) — 界面审查记录

> 文档分层约定：`GOAL` / `migration` 是**立项设计**，允许保留当时的目标与未落地项；
> `PLAN.md` 的「当前状态」与「变更记录」是**唯一进度事实来源**；两者冲突时改文档，别改代码来迁就文档。

## 致谢

EasyTrain 的起点是 [CiE-XinYuChen/EXAM-MASTER](https://github.com/CiE-XinYuChen/EXAM-MASTER)
（Flask + SQLite 的在线刷题系统，MIT，Copyright © 2024 Shayne Chen）。
最初版本的界面设计与实现沿用了它：题库 / 练习 / 模拟考试 / 统计的页面结构、卡片式题目与
移动端单手操作的约定、四种题型与题库字段、学习模式划分，都来自那个项目。
现在这版是重写实现（Svelte + Hono + Capacitor），沿用的范围与上游许可原文
见 [THIRD-PARTY-NOTICES.md §1](THIRD-PARTY-NOTICES.md)。

其余开源依赖（Svelte、Hono、Zod、Capacitor、AndroidX、Vite、Vitest、Wrangler 等）
的版本与许可，见同一份文件的其余章节。

## 许可证

本项目以 [MIT 许可证](LICENSE) 发布，Copyright (c) 2026 KaibaiToday。

早期版本与界面设计衍生自 EXAM-MASTER（MIT，Copyright © 2024 Shayne Chen），
其声明随 [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md) 一同分发。
