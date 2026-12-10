# mobile/ — WebView 壳（Capacitor）

把 [EasyTrain](../README.md) 的 Web 站点装进 Android / iOS 的原生壳里。
**壳只做四件事**：加载打包在 APK 里的静态页面、把系统返回键映射到 WebView 历史、
启动时自检更新、状态栏/安全区。导航、预取、转场、防重、乐观 UI 全在 Web 层。

## 运行模式：本地静态 + 远程 API

`capacitor.config.json` 里**没有** `server.url`，页面来自 APK 内的 `www/`（`https://localhost`），
接口指向线上 Worker（`web/src/lib/api.ts` 的 `nativeApiBase()`，默认 `https://example.com`）。

- 首屏不依赖网络加载页面资源，只有数据请求走网络；
- 因为页面 origin 是 `https://localhost`，接口是跨站请求：Worker 对
  `https://localhost` / `capacitor://localhost` / `http://localhost` 放行 CORS（`worker/src/cors.ts`），
  会话 Cookie 用 `SameSite=None; Secure`；
- 升级壳不需要重新装 App 之外的东西，但**改了 Web 代码仍需重新发版**（页面是打包进去的）。

## 结构

```text
mobile/
├── capacitor.config.json      # appId / appName / webDir
├── version.properties         # versionCode / versionName（唯一数据源，脚本自动维护）
├── www/                       # Web 构建产物副本（prepare-www.ps1 生成，已 gitignore）
├── scripts/
│   ├── prepare-www.ps1        # 构建 web 并同步到 www/（剔除 download/，避免"包中包"）
│   ├── build-android.ps1      # 只打包（-Release 出签名包）
│   └── release-apk.ps1        # 发版：升版本 + 打包 + 写 md5 清单 + 上传静态资源
└── android/
    └── app/src/main/java/icu/imoyuuz/easytrain/
        ├── MainActivity.java  # 返回键 → WebView 历史栈
        └── AppUpdater.java    # 启动自检更新
```

## 构建（Windows）

前置：JDK 21、Android SDK（platform 35 + build-tools 35.0.0）、Node 20+。
工具链默认在 `%USERPROFILE%\android-toolchain`（`jdk/` 与 `sdk/`），
放在别处时设 `EASY_JDK_HOME` / `EASY_ANDROID_SDK`（改名前的 `EXAM_*` 变量仍然兼容）。

```powershell
cd mobile
npm install
.\scripts\build-android.ps1            # debug
.\scripts\build-android.ps1 -Release   # 签名 release
```

## 发版（一条命令）

```powershell
cd mobile
.\scripts\release-apk.ps1 -Bump minor -Notes "支持自动更新"
```

脚本按顺序做六件事：

1. **升版本**：`versionCode` 每次 +1；`versionName` 按 `-Bump patch|minor|major` 递进（默认 patch）。
   两者写回 `mobile/version.properties`，`app/build.gradle` 从那里读，不再手改 gradle。
2. `prepare-www.ps1`：构建 Web 并同步到 `www/`（**剔除 `download/`**，否则每个版本会把上一个版本的 APK 塞进包里）。
3. `cap sync android`。
4. `gradlew assembleRelease`，签名用 `mobile/keystore/keystore.properties`。
5. **写清单**：把包复制成 `web/public/download/app-latest.apk`（外加同内容的 `app-release.apk` 兼容旧链接），
   计算 MD5，生成：
   - `app-latest.json` —— 更新清单
   - `app-latest.apk.md5` —— 纯文本 MD5
6. `npm run build -w web` + `wrangler deploy`（Worker 名与 D1 ID 取自本地未入库的 `worker/wrangler.jsonc`），
   把清单和安装包随站点静态资源一起上传；上传后回读线上清单核对 MD5。

产物：

| 文件 | 用途 |
| --- | --- |
| `mobile/android/app/build/outputs/apk/release/app-release.apk` | 本次构建 |
| `mobile/dist/easytrain-release-<版本>.apk` | 留档（gitignore） |
| `web/public/download/*` | 线上分发（gitignore，随 worker 部署） |

`-SkipDeploy` 只打包不上传。

## 自动更新

App 启动时 `AppUpdater.checkOnLaunch()` 起一个后台线程，GET
`https://example.com/download/app-latest.json`：

```json
{
  "versionCode": 5,
  "versionName": "1.4",
  "size": 3256921,
  "md5": "f9286eb37fac04c281ed9fed1e2b2eda",
  "url": "https://example.com/download/app-latest.apk",
  "notes": "本次更新说明（会显示在弹窗里）",
  "publishedAt": "2026-11-03T13:34:01Z"
}
```

流程：`versionCode` 比本地大 → 弹「发现新版本」→ 用户点「立即更新」→ 下载到
`cache/update/app-latest.apk` → **校验 MD5，不一致直接删掉重来** → 交给系统安装器（FileProvider）。

- 任何一步失败都只写日志、不打扰用户；更新不能挡住 App 使用。
- 已是最新时会顺手清掉上次的下载残留。
- Android 8+ 首次装包需要「安装未知应用」授权，没授权时会跳到系统设置并提示。
- **1.0 / 1.1 的包没有更新器**，那批用户需要手动装一次新包之后才有自动更新。
- **1.2 及更早的包用的是旧包名 `icu.imoyuuz.exammaster`**。改名后的包在系统里是另一个应用，
  旧包内置的更新器会把它当成新应用去装，结果两个图标并排；那批用户手动装一次新包、卸掉旧包即可。
- 签名必须始终用 `mobile/keystore/easytrain-release.jks`（1.2 时代叫 `exam-master-release.jks`，
  密钥本身没换，只是跟着项目改了文件名），否则新包装不上旧包（`INSTALL_FAILED_UPDATE_INCOMPATIBLE`）。

## 返回键

`MainActivity.onBackPressed()` 直接调 `webView.canGoBack()/goBack()`：
站内导航是 History API 的 `pushState`，这类同文档导航同样进 WebView 会话历史，
`goBack()` 触发的 `popstate` 由前端路由接住重渲染。
壳里不需要知道任何路由规则，也不依赖页面暴露 JS 钩子（旧版的 `window.__emBack` 已随 Flask 版一起消失）。
栈底再按返回才退出应用。

## 已知边界

- **外链**：`capacitor.config.json` 未配置 `allowNavigation`，站外链接会留在 WebView 内；
  需要跳系统浏览器时再加 `@capacitor/app` 的 `openUrl`。
- **不做离线数据**：页面是本地静态的，但接口断网时仍会提示网络错误，没有本地缓存库。
- **iOS**：`npx cap add ios` 需要 macOS + Xcode，仓库未生成 `ios/`；返回键与更新器都是 Android 侧实现，
  iOS 需要各自的 `WKWebView` 版本。
