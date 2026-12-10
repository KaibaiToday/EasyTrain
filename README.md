# EasyTrain

一个自托管的题库与刷题工具：**整理题库 → 按模块练习 → 组卷考试 → 回顾错题与进度**。
Svelte 5 前端 + Hono / Cloudflare Workers 后端 + D1 数据库，单 Worker 同源部署；
同一套页面套一层 Capacitor 壳，就是首屏离线可开、支持自动更新的 Android 应用。

许可证：[MIT](LICENSE) ｜ 第三方组件与衍生来源：[THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md)

## 功能特性

| 模块 | 说明 |
| --- | --- |
| 题库管理 | 四种题型（单选 / 多选 / 判断 / 填空）；手工出题与编辑；JSON / CSV 导入（校验预览 → 确认写入，支持新增 / 跳过重复 / 按题号覆盖）；整库导出（模板 / raw / CSV）；题目反馈 |
| 检索与筛选 | 按**题干、答案、题号**搜索（填空匹配答案文本，选择题匹配正确选项内容）；题型 / 模块 / 难度筛选 |
| 练习 | 随机 / 顺序 / 错题 / 收藏 / 到期复习五种模式，可按模块多选；单题焦点、逐项解析、下一题预取、作答草稿 |
| 考试 | 自定题量 / 模块 / 题型组卷；限时模式与倒计时；答题卡；交卷判分与答卷回顾；四种题型均可作答 |
| 复习调度 | SM-2 式间隔重复：答对拉长间隔、答错重置并下调 ease，到期自动进入「今日复习」 |
| 记录与统计 | 练习归档、归档详情与答题足迹；正确率、连续天数、模块掌握度 |
| 权限与访问 | 模块级授权（`user_scopes`，默认最小可见）；**题库邀请码**（限定模块 / 兑换次数 / 有效期，含兑换记录）；同伴监督（双向同意建立与解除）；管理员后台 |
| 题面富文本 | 图片 `[!image:…]` 与公式 `$…$` / `$$…$$`（Temml → MathML，按需懒加载）；看图器；出题预览 |
| 图片存储 | 可选 Cloudflare R2 绑定：编辑页上传、JSON `resources` 内嵌 base64 自动导入，本站固定链接读取 |
| Android | Capacitor 7 壳：APK 内本地静态首屏 + 远程 API；启动自检更新（MD5 校验后拉起安装器） |

## 架构

```text
shared/   共享契约与纯逻辑：Zod 类型、题库文件解析、富文本解析（前后端同源）
worker/   Hono API + D1 + R2 + 会话；wrangler 配置模板与 SQL 迁移
web/      Svelte 5 SPA；styles/ 五层样式（tokens → base → app → motion → mobile）
mobile/   Capacitor Android 壳 + 发版脚本（详见 mobile/README.md）
bench/    判题微基准、产物体积预算、题面渲染守卫
docs/     使用指南、设计规范与项目历史文档
```

请求路径（单 Worker 同源部署）：

```text
浏览器 / Android WebView
   │  同源 HTTPS（Cookie 会话）
   ▼
Cloudflare Worker
   ├─ /api/*  → Hono 路由（鉴权 → 模块范围过滤 → 业务）
   │             ├─ D1（SQLite）：题库 / 记录 / 权限 / 邀请码
   │             └─ R2（可选）：题目图片上传与读取
   └─ 其余    → 静态资源（web/dist）+ SPA fallback
```

关键机制：

- **会话**：HMAC-SHA256 签名 Cookie（`et_session`）+ `session_version` 列实现删号 / 改密 / 改角色后的即时撤销；密码为 werkzeug 兼容的 PBKDF2-SHA256。
- **权限**：题库列表、详情、练习、组卷、统计统一走 [worker/src/scope.ts](worker/src/scope.ts) 的模块过滤（进程内缓存 30 s）。新用户无授权行 = 看不到任何题目；`*` = 全部模块；管理员不受限。
- **邀请码**：管理员签发限定模块的邀请码（可设兑换上限与有效期），用户在 `/redeem` 兑换后写入 `user_scopes`；码本身以 HMAC 哈希存储，可用 `INVITE_CODE_SECRET` 独立配置长期密钥。
- **判题与复习**：[worker/src/domain.ts](worker/src/domain.ts) 纯函数（判题、间隔重复、过滤构造），不依赖运行时，便于单测与微基准。
- **富文本**：`shared/src/rich.ts` 解析题面 → `RichText.svelte` 渲染；公式引擎 Temml 固定为独立 `math-*.js` chunk，只有题面出现 `$` 才下载。
- **移动端**：页面打包进 APK（`https://localhost`），数据请求走线上 Worker（CORS 放行壳 origin，Cookie `SameSite=None; Secure`）；更新协议见 [mobile/README.md](mobile/README.md)。

## 快速开始（从裸仓库到部署）

前置：Node.js ≥ 20（CI 用 22）、npm 10+；Cloudflare 账号（部署需要）。Android 另需 JDK 21 与 Android SDK，见 [mobile/README.md](mobile/README.md)。

### 1. 克隆与安装

```bash
git clone <你的仓库地址> easytrain && cd easytrain
npm install        # Windows 上若 esbuild postinstall 报 EPERM/EBUSY，改用 npm install --ignore-scripts
```

### 2. 编写配置

```bash
npm run config:init -w worker    # 从模板生成 worker/wrangler.jsonc（不入库）
npx wrangler d1 create <你的库名>  # 在 worker/ 下执行，得到 database_id
```

- 填写 `worker/wrangler.jsonc`：Worker 名、D1 库名与 ID；可选 R2 绑定（见 [R2 题目图片存储](docs/r2-storage.md)）。
- 新建 `worker/.dev.vars`（不入库）：

  ```ini
  SECRET_KEY=<随机字符串>          # 必填，会话签名
  INVITE_CODE_SECRET=<随机字符串>  # 可选，邀请码长期密钥；缺省回落 SECRET_KEY
  ```

### 3. 初始化本地数据库

```bash
cd worker
npx wrangler d1 migrations apply <你的库名> --local   # 按序执行 0001–0005
# 可选：300 道示例题 + 演示账号（admin / learner，密码均 practice123，仅限本地）
npx wrangler d1 execute <你的库名> --local --file=db/seed.sql
```

本地重建也可以直接用 `db/schema.sql`（含全部表与索引的快照，不需要逐条跑迁移）。

### 4. 运行

```bash
npm run dev          # 构建 SPA → wrangler dev（http://127.0.0.1:8787）
npm run dev -w web   # 只调前端：Vite 5173，/api 代理到 8787
```

### 5. 测试

```bash
npm test             # Vitest + workerd + 真实 D1（本地）：单测 + API 集成
npm run typecheck    # tsc --noEmit（worker）+ svelte-check（web）
npm run check        # 全量门禁：题面守卫 + 类型 + 测试 + 判题基准 + 体积预算（CI 跑的就是它）
```

> 已知环境问题：个别 Windows 机器上 Miniflare 无法创建缓存目录（`CreateDirectory 拒绝访问`），
> 测试会在启动阶段失败。这是 workerd 的环境权限问题，不是代码问题；可换用权限正常的目录或机器运行。

### 6. 部署（Web + API）

```bash
npx wrangler login                          # 或配置 CLOUDFLARE_API_TOKEN
cd worker
npx wrangler secret put SECRET_KEY          # 生产密钥；用邀请码功能建议再 put INVITE_CODE_SECRET
npx wrangler d1 migrations apply <你的库名> --remote   # 存量库升级必跑
cd ..
npm run deploy -w worker                    # 先校验占位符已填，再构建上传 + wrangler deploy
```

自定义域在 Cloudflare 控制台绑定（Workers → 目标 Worker → Settings → Domains & Routes）。
`assets.run_worker_first` 只让 `/api/*` 进 Worker，其余交给静态资源 + SPA fallback。

**R2 图片（可选）**：在 `wrangler.jsonc` 配置 `MEDIA_BUCKET` 绑定即可在编辑页上传图片，或在 JSON `resources` 中内嵌 base64 自动导入；直接绑定已有桶，无需 S3 密钥或公开桶。详见 [R2 题目图片存储](docs/r2-storage.md)。

### 7. Android（可选）

```powershell
cd mobile
npm install
.\scripts\release-apk.ps1 -Bump patch -Notes "本次更新说明"
```

一条命令完成：升版本 → 同步 Web 产物 → 签名打包 → MD5 清单 → 随站点部署 → 回读核对。
签名库准备、工具链与更新协议见 [mobile/README.md](mobile/README.md)。

## 常用脚本

| 命令 | 作用 |
| --- | --- |
| `npm run dev` | 构建前端 + 启动 Worker 本地服务 |
| `npm run build` | 构建 SPA 到 `web/dist` |
| `npm test` | Worker 单测 + 集成测试（workerd + 真实 D1） |
| `npm run typecheck` | worker `tsc` + web `svelte-check` |
| `npm run bench` | 判题热路径微基准 |
| `npm run size` | 产物体积与预算比对 |
| `npm run rich` | 扫 `web/src` 题面字段裸插值（漏改 `<RichText>` / `plainRich()` 会失败） |
| `npm run check` | 以上门禁全跑，CI 配置见 [.github/workflows/ci.yml](.github/workflows/ci.yml) |

## 已知限制（有意保留，不是待修 bug）

| 限制 | 说明 |
| --- | --- |
| 无离线队列 | 草稿存 `sessionStorage` / `localStorage`，刷新不丢；断网提交失败不会自动补交 |
| 无 e2e | 门禁是 `npm run check`，界面靠人工截图复核 |
| 管理员角色由部署方维护 | 用户管理接口不开放管理员创建，角色在 D1 维护 |
| 权限缓存 30 s | `scope.ts` 进程内缓存；多实例部署时失效语义需自行处理 |
| 权限查询失败开放 | `user_scopes` 查询抛错时兜底放行，避免迁移未跑整站 500（CODE_REVIEW #2 的已知取舍） |

逐条依据与理由见 [CODE_REVIEW.md](CODE_REVIEW.md)。

## 部署方私有配置

Worker 名、D1 库名与 ID、自定义域都是部署方自己的资源，仓库只放模板：

| 文件 | 是否入库 | 说明 |
| --- | --- | --- |
| `worker/wrangler.example.jsonc` | 是 | 模板，占位符形如 `<your-worker-name>` |
| `worker/wrangler.jsonc` | 否 | 本地实际配置，`config:init` 生成后手填 |
| `worker/wrangler.test.jsonc` | 是 | 单测专用假配置（假库名 + 全零 UUID） |
| `worker/.dev.vars` | 否 | 本地密钥（`SECRET_KEY` 等） |
| `mobile/keystore/` | 否 | Android 签名库与口令 |

`wrangler deploy` 前会先跑 `ensure-config.mjs --strict`，占位符没填直接失败，避免误部署。

## 文档导航

**使用与规范（现行）**

- [JSON 出题与图片打包指南](docs/question-authoring-guide.md) — 字段规则、resources 内嵌图片、审核与重试
- [公式撰写规范](docs/math-authoring-guide.md) — `$…$` 写法、转义陷阱、导入格式、审稿清单
- [R2 题目图片存储](docs/r2-storage.md) — 绑定、上传、资源导入与清理
- [视觉设计规范（桌面）](docs/visual-design-spec.html) · [移动端视觉规范](docs/mobile-design-spec.html) · [题面富文本视觉规范](docs/rich-text-visual-spec.html)
- [设计令牌参考值](docs/design-tokens.css) — 落地以 `web/src/styles/tokens.css` 为准
- [mobile/README.md](mobile/README.md) — Android 壳、构建、发版与自动更新协议

**项目历史（立项与过程记录，不代表当前进度）**

- [GOAL.md](GOAL.md) — 项目目标与范围（立项意图）
- [PLAN.md](PLAN.md) — 实施计划与变更记录（进度事实来源）
- [CODE_REVIEW.md](CODE_REVIEW.md) — 安全与体验审查，逐项标注「已修复 / 暂不解决」
- [Flask → Svelte + Hono 迁移设计](docs/migration-svelte-hono.md)
- [题面嵌图方案选型](docs/image-embed-options.md)（方案 A 已实施）· [公式渲染方案选型](docs/math-render-options.md)（方案 B：Temml → MathML）
- [富文本实施计划](docs/rich-text-work-plan.md) · [界面审查记录](docs/ui-ux-audit.md)

> 分层约定：`GOAL` / 迁移设计是**立项文档**，允许保留当时的目标与未落地项；
> `PLAN.md` 的「当前状态」与「变更记录」是**唯一进度事实来源**；冲突时改文档，别改代码迁就文档。

## 开源引用与致谢

EasyTrain 的起点是 [CiE-XinYuChen/EXAM-MASTER](https://github.com/CiE-XinYuChen/EXAM-MASTER)
（Flask + SQLite 在线刷题系统，MIT，Copyright © 2024 Shayne Chen）。
最初版本的界面设计与实现沿用了它：页面结构、卡片式题目、移动端单手操作约定、四种题型与题库字段、学习模式划分。
当前版本为 Svelte + Hono + Capacitor 重写实现；沿用范围与上游许可原文见 [THIRD-PARTY-NOTICES.md §1](THIRD-PARTY-NOTICES.md)。

主要开源依赖（完整版本与许可清单见 [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md)）：

| 项目 | 用途 |
| --- | --- |
| [Svelte](https://svelte.dev) / [Vite](https://vite.dev) | 前端框架与构建 |
| [Hono](https://hono.dev) | Worker 侧 HTTP 路由与中间件 |
| [Zod](https://zod.dev) | 前后端共享的请求 / 响应契约 |
| [Temml](https://github.com/ronkok/Temml) | LaTeX → MathML 公式排版（懒加载） |
| [Capacitor](https://capacitorjs.com) / [AndroidX](https://developer.android.com/jetpack/androidx) | Android 壳与原生兼容层 |
| [Vitest](https://vitest.dev) / [Wrangler](https://developers.cloudflare.com/workers/wrangler/) | 测试与 Cloudflare 部署 |
| [TypeScript](https://www.typescriptlang.org) | 类型系统 |

动效设计在原则层面参考了 Microsoft Fluent Design 与 Material Design 3 的公开指南（仅方法论，未复制代码或素材）。
图标为手绘内联 SVG，字体只用系统字体栈，无第三方素材。

## 许可证

本项目以 [MIT 许可证](LICENSE) 发布，Copyright (c) 2026 KaibaiToday。
早期版本与界面设计衍生自 EXAM-MASTER（MIT，Copyright © 2024 Shayne Chen），
其声明随 [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md) 一同分发。