<#
.SYNOPSIS
    一行发布 Android 版：升版本号 -> 同步 Web 产物 -> 签名打包 -> 算 md5 -> 写清单 -> 上传静态资源。

.DESCRIPTION
    产物与上传内容（都在 web/public/download/，随站点静态资源一起部署）：
        app-latest.apk      最新安装包
        app-latest.json     更新清单：versionCode / versionName / size / md5 / url / notes / publishedAt
        app-latest.apk.md5  纯文本 md5（给人看与脚本用）
        app-release.apk     同一份包的固定文件名，兼容旧二维码与旧链接

    App 启动时（AppUpdater.java）读取 app-latest.json：
    versionCode 比本地大 -> 下载 -> 校验 md5 -> 拉起系统安装器。

.EXAMPLE
    .\release-apk.ps1 -Bump minor -Notes "支持自动更新"
    .\release-apk.ps1 -SkipDeploy        # 只打包，不上传
#>
param(
    [ValidateSet('patch', 'minor', 'major', 'none')][string]$Bump = 'patch',
    [string]$Notes = '',
    [switch]$SkipDeploy
)

$ErrorActionPreference = 'Stop'

$mobile = Split-Path -Parent $PSScriptRoot
$root = Split-Path -Parent $mobile
$verFile = Join-Path $mobile 'version.properties'
$dist = Join-Path $mobile 'dist'
$pub = Join-Path $root 'web\public\download'
$apkOut = Join-Path $mobile 'android\app\build\outputs\apk\release\app-release.apk'
# 发布前替换为你自己的站点域名
$baseUrl = 'https://example.com/download'

# ---------- 1. 版本号 ----------
$code = 1
$name = '1.0'
foreach ($line in Get-Content $verFile) {
    if ($line -match '^\s*versionCode\s*=\s*(\d+)') { $code = [int]$Matches[1] }
    if ($line -match '^\s*versionName\s*=\s*([0-9.]+)') { $name = $Matches[1] }
}
$code += 1
$parts = @($name.Split('.') | ForEach-Object { [int]$_ })
while ($parts.Count -lt 3) { $parts += 0 }
switch ($Bump) {
    'major' { $parts[0] += 1; $parts[1] = 0; $parts[2] = 0 }
    'minor' { $parts[1] += 1; $parts[2] = 0 }
    'patch' { $parts[2] += 1 }
}
$name = ($parts -join '.')
if ($name -match '^(\d+\.\d+)\.0$') { $name = $Matches[1] }

Set-Content -Path $verFile -Encoding ASCII -Value @(
    '# Managed by mobile/scripts/release-apk.ps1 -- do not edit by hand.',
    '# versionCode increases on every release build; versionName is bumped by -Bump.',
    "versionCode=$code",
    "versionName=$name"
)
Write-Host "==> 版本 $name (versionCode $code)"

# ---------- 2. Web 产物 + Capacitor 同步 ----------
& powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $PSScriptRoot 'prepare-www.ps1')
if ($LASTEXITCODE -ne 0) { throw 'prepare-www.ps1 失败' }

Push-Location $mobile
try {
    & npx.cmd cap sync android
    if ($LASTEXITCODE -ne 0) { throw 'cap sync 失败' }
} finally {
    Pop-Location
}

# ---------- 3. 签名打包 ----------
& powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $PSScriptRoot 'build-android.ps1') -Release
if ($LASTEXITCODE -ne 0) { throw 'gradle assembleRelease 失败' }
if (-not (Test-Path $apkOut)) { throw "未找到 APK：$apkOut" }

# ---------- 4. md5 与更新清单 ----------
$md5 = (Get-FileHash -Path $apkOut -Algorithm MD5).Hash.ToLower()
$size = (Get-Item $apkOut).Length
New-Item -ItemType Directory -Force -Path $pub | Out-Null
Copy-Item $apkOut (Join-Path $pub 'app-latest.apk') -Force
Copy-Item $apkOut (Join-Path $pub 'app-release.apk') -Force

$utf8 = New-Object System.Text.UTF8Encoding($false)
$manifest = [ordered]@{
    versionCode = $code
    versionName = $name
    size        = $size
    md5         = $md5
    url         = "$baseUrl/app-latest.apk"
    notes       = $Notes
    publishedAt = (Get-Date).ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ')
} | ConvertTo-Json -Depth 4
[System.IO.File]::WriteAllText((Join-Path $pub 'app-latest.json'), $manifest, $utf8)
[System.IO.File]::WriteAllText((Join-Path $pub 'app-latest.apk.md5'), "$md5  app-latest.apk`n", $utf8)

New-Item -ItemType Directory -Force -Path $dist | Out-Null
Copy-Item $apkOut (Join-Path $dist "easytrain-release-$name.apk") -Force

# ---------- 5. 上传静态资源 ----------
if ($SkipDeploy) {
    Write-Host '==> 已跳过部署（-SkipDeploy）'
} else {
    Push-Location $root
    try {
        & npm.cmd run build -w web
        if ($LASTEXITCODE -ne 0) { throw 'web 构建失败' }
    } finally {
        Pop-Location
    }

    Push-Location (Join-Path $root 'worker')
    try {
        # 部署需要真实的 Worker 名与 D1 ID（在未入库的 wrangler.jsonc 里）
        & node scripts/ensure-config.mjs --strict
        if ($LASTEXITCODE -ne 0) { throw 'worker/wrangler.jsonc 未就绪：请填写 Worker 名与 D1 库名 / ID' }
        & npx.cmd wrangler deploy
        if ($LASTEXITCODE -ne 0) { throw 'wrangler deploy 失败' }
    } finally {
        Pop-Location
    }

    # 回读线上清单，确认这次真的换上去了（CDN 可能慢一拍，只告警不报错）
    $remote = $null
    for ($i = 0; $i -lt 5; $i++) {
        try {
            $remote = Invoke-RestMethod -Uri "$baseUrl/app-latest.json?t=$([DateTimeOffset]::UtcNow.ToUnixTimeSeconds())" -UseBasicParsing
            if ($remote.md5 -eq $md5) { break }
        } catch { }
        Start-Sleep -Seconds 2
    }
    if ($remote -and $remote.md5 -eq $md5) {
        Write-Host '==> 线上清单已更新，md5 一致'
    } else {
        Write-Warning "线上清单尚未更新（期望 md5 $md5），请稍后自行核对 $baseUrl/app-latest.json"
    }
}

Write-Host ''
Write-Host "版本   : $name (versionCode $code)"
Write-Host "大小   : $([math]::Round($size / 1MB, 2)) MB"
Write-Host "MD5    : $md5"
Write-Host "APK    : $apkOut"
Write-Host "清单   : $baseUrl/app-latest.json"
Write-Host "安装包 : $baseUrl/app-latest.apk"
