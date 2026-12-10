# 第三方开源组件声明（Third-Party Notices）

EasyTrain 自身以 [MIT 许可证](LICENSE) 发布。本项目在构建与运行过程中使用了下列开源项目，
它们仍归各自的版权人所有，并按其自身许可证授权使用。本文件按「是否随产物分发」分组，
便于分发二进制（APK）或静态页面时判断需要保留哪些声明。

- 版本号与 `package.json` / `package-lock.json` / `variables.gradle` 一致；
- 每个包的完整许可证原文随包提供，安装后可在此查看：`node_modules/<包名>/LICENSE`；
- §2 以下的依赖均为按原样（as-is）使用、未做修改；本项目确实**改写**过的源代码只有 §1 的上游项目。

---

## 1. 衍生来源：EXAM-MASTER

EasyTrain 不是从零开始的独立实现：最初的版本与整套界面设计沿用自下面这个开源项目，
之后才重写为 Svelte + Hono + Capacitor 架构。按 MIT 的要求，在此保留其版权与许可声明。

| 项 | 内容 |
| --- | --- |
| 项目 | EXAM-MASTER（一款基于 Flask 的在线刷题系统） |
| 仓库 | <https://github.com/CiE-XinYuChen/EXAM-MASTER> |
| 作者 | Shayne Chen（GitHub [@CiE-XinYuChen](https://github.com/CiE-XinYuChen)） |
| 许可证 | MIT，Copyright © 2024 Shayne Chen |
| 上游技术栈 | Flask + SQLite + Jinja 服务端渲染，原生 CSS/JS；另含 `ExamMasterAndroid/`（Kotlin + Jetpack Compose） |

**沿用的部分**

- **界面设计**：题库、练习、模拟考试、统计等页面的信息架构与视觉语言——卡片式题目、
  选项排布、底部操作条、答题卡，以及移动端单手操作的基本约定；
- **产品形态与数据模型**：四种题型（单选 / 多选 / 判断 / 填空）、题库字段
  （题号、题干、选项、答案、难度、题型、类别、解析）、学习模式（随机未答、顺序续答、错题复习、收藏复习）、
  考试快照与多用户学习记录；
- **早期版本代码**：Flask + Jinja 的那一版实现是本项目的起点，其会话、判题与题库导入逻辑
  是本次重写时的参照。

**重写后的差异**

现在的 Web 端是 Svelte 5 + Hono on Cloudflare Workers 的独立实现，原生壳改为 Capacitor，
样式重做为五层设计令牌体系（`tokens/base/app/motion/mobile`）；迁移过程见
[docs/migration-svelte-hono.md](docs/migration-svelte-hono.md)。

`worker/db/seed.sql` 的 300 道示例题仅用于演示；若要沿用上游的 `questions.csv`，
那批题目同样受下面的 MIT 许可约束。

**上游许可证原文（MIT）**

```text
MIT License

Copyright © 2024 Shayne Chen

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## 2. 随产物分发的运行时依赖

以下组件会被编译进 `web/dist` 的 JS、运行在 Cloudflare Worker 上，或打包进 Android APK。

| 组件 | 版本 | 许可证 | 用途 | 出现在 |
| --- | --- | --- | --- | --- |
| [Svelte](https://svelte.dev) | 5.57.2 | MIT | 前端框架（编译期产出，运行时代码极薄） | Web 包 |
| [Zod](https://zod.dev) | 3.25.76 | MIT | 请求/响应契约校验，前后端共用同一套 schema | Web 包、Worker |
| [Hono](https://hono.dev) | 4.13.13 | MIT | Worker 侧 HTTP 路由与中间件 | Worker（服务端） |
| [Temml](https://github.com/ronkok/Temml) | 0.14.0 | MIT | LaTeX → MathML 公式排版（懒加载 `math-*.js` chunk，Copyright © 2020 Ron Kok） | Web 包、APK 内静态页面 |
| [Capacitor Core / Android](https://capacitorjs.com) | 7.6.9 | MIT | WebView 原生壳、插件桥、`BridgeActivity` | APK |
| [AndroidX AppCompat](https://developer.android.com/jetpack/androidx) | 1.7.0 | Apache-2.0 | 原生主题与兼容层 | APK |
| [AndroidX CoordinatorLayout](https://developer.android.com/jetpack/androidx) | 1.2.0 | Apache-2.0 | 壳层布局 | APK |
| [AndroidX Core](https://developer.android.com/jetpack/androidx) | 1.15.0 | Apache-2.0 | 核心工具（FileProvider 等） | APK |
| [AndroidX Core SplashScreen](https://developer.android.com/jetpack/androidx) | 1.0.1 | Apache-2.0 | 启动画面 | APK |
| [Apache Cordova Android](https://cordova.apache.org) | 10.1.1 | Apache-2.0 | Capacitor 的 Cordova 兼容层（`capacitor-cordova-android-plugins`） | APK |

> AndroidX 组件以二进制 AAR 形式由 Maven 依赖引入，未修改。

## 3. 构建、测试与部署工具（不随产物分发）

这些工具只在开发机与 CI 上运行，其代码不会进入 `web/dist`、Worker 或 APK，
因此不构成对终端用户的分发；此处仍完整列出以表感谢与可追溯。

| 组件 | 版本 | 许可证 | 用途 |
| --- | --- | --- | --- |
| [Vite](https://vite.dev) | 7.3.7 | MIT | 前端构建与开发服务器 |
| [@sveltejs/vite-plugin-svelte](https://github.com/sveltejs/vite-plugin-svelte) | 6.2.4 | MIT | Svelte 编译集成 |
| [svelte-check](https://github.com/sveltejs/language-tools) | 4.x | MIT | 模板与类型检查 |
| [TypeScript](https://www.typescriptlang.org) | 5.9.3 | Apache-2.0 | 类型系统与类型擦除编译 |
| [Vitest](https://vitest.dev) | 4.1.12 | MIT | Worker 单元测试 |
| [@cloudflare/vitest-pool-workers](https://github.com/cloudflare/workers-sdk) | 0.23.x | MIT OR Apache-2.0 | 在 workerd 中跑测试 |
| [@cloudflare/workers-types](https://github.com/cloudflare/workers-types) | 5.20261023.1 | MIT OR Apache-2.0 | Worker 运行时类型声明 |
| [Wrangler](https://developers.cloudflare.com/workers/wrangler/) | 4.152.0 | MIT OR Apache-2.0 | Worker 本地运行与部署 |
| [Gradle Wrapper](https://gradle.org) / [Android Gradle Plugin](https://developer.android.com/build) | 8.11.1 / 8.x | Apache-2.0 | Android 构建 |

## 4. 传递依赖（间接依赖）

两个 npm 工程各自带一棵依赖树，完整清单以 `package-lock.json`（提交入库）为准。

**根工程 / Web / Worker（252 个包，不含本仓库的 3 个工作区）**

| 许可证 | 包数 |
| --- | --- |
| MIT | 166 |
| Apache-2.0 | 43 |
| MIT OR Apache-2.0 | 6 |
| Apache-2.0 AND LGPL-3.0-or-later | 6 |
| LGPL-3.0-or-later | 20 |
| ISC | 3 |
| CC0-1.0 / BSD-3-Clause / 0BSD | 各 1 |

其中 20 个 `LGPL-3.0-or-later` 全部是 `@img/sharp-libvips-*` 的**预编译平台二进制**，
只被 `wrangler` 与 `@cloudflare/vitest-pool-workers` 在开发期按需下载（用于图片处理），
**不参与任何构建产物的链接，也不随 APK 或站点分发**。

**移动端壳（92 个包）**

| 许可证 | 包数 |
| --- | --- |
| MIT | 68 |
| ISC | 11 |
| BlueOak-1.0.0 | 10 |
| Apache-2.0 | 1 |
| Unlicense | 1 |
| 0BSD | 1 |

复核命令（在仓库根目录执行，无需联网）：

```bash
npm ls --all > /dev/null   # 依赖树是否完整
node -e "const l=require('./package-lock.json');const c={};for(const k in l.packages){const v=l.packages[k];if(!k.startsWith('node_modules/'))continue;const n=v.license||'UNKNOWN';c[n]=(c[n]||0)+1}console.log(c)"
```

## 5. 素材与设计参考

- **字体**：只使用系统字体栈（`-apple-system`、`PingFang SC`、`Microsoft YaHei`、`system-ui`），
  仓库内没有任何 webfont 文件。
- **图标**：`web/src/components/Icon.svelte` 内为手绘 SVG（24 栅格、1.75 描边、圆角端点），
  未引入任何第三方图标库。
- **图片与插画**：无第三方素材，界面由 CSS 与内联 SVG 构成。
- **界面与交互**：早期版本沿用了 [EXAM-MASTER](#1-衍生来源exam-master) 的设计，署名见 §1。
- **动效设计**：《视觉设计规范》与《移动端视觉规范》在**设计原则**层面参考了
  Microsoft Fluent Design 与 Material Design 3 的公开指南（时长、缓动、层级、状态反馈），
  仅借鉴方法论与参数规律，未复制其代码或素材。

## 6. 分发时的义务

- 分发站点或 APK 时，请一并保留 `LICENSE` 与本文件（含 §1 的上游版权声明）；
- 若修改并再分发任何 MIT / Apache-2.0 / LGPL 组件，需遵守对应许可证的署名与源码提供条款
  （本项目除 §1 的衍生改写外，未做其他修改）；
- 本文件会随依赖升级而更新，新增依赖时请同步补充对应行。
