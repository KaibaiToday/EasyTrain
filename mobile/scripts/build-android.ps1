# Build Android APK (debug by default). Toolchain lives in %USERPROFILE%\android-toolchain.
param([switch]$Release)

$ErrorActionPreference = 'Stop'

# 工具链位置可覆盖：EASY_* 为准，EXAM_* 是改名前的旧变量，继续兼容。
$root = if ($env:EASY_ANDROID_ROOT) { $env:EASY_ANDROID_ROOT } elseif ($env:EXAM_ANDROID_ROOT) { $env:EXAM_ANDROID_ROOT } else { Join-Path $env:USERPROFILE 'android-toolchain' }
$jdkHome = if ($env:EASY_JDK_HOME) { $env:EASY_JDK_HOME } elseif ($env:EXAM_JDK_HOME) { $env:EXAM_JDK_HOME } else { (Get-ChildItem (Join-Path $root 'jdk') -Directory | Select-Object -First 1).FullName }
$sdk = if ($env:EASY_ANDROID_SDK) { $env:EASY_ANDROID_SDK } elseif ($env:EXAM_ANDROID_SDK) { $env:EXAM_ANDROID_SDK } else { Join-Path $root 'sdk' }

if (-not (Test-Path $jdkHome)) { throw "JDK not found: $jdkHome" }
if (-not (Test-Path (Join-Path $sdk 'platforms'))) { throw "Android SDK not found: $sdk" }

$env:JAVA_HOME = $jdkHome
$env:ANDROID_HOME = $sdk
$env:ANDROID_SDK_ROOT = $sdk
$env:PATH = "$jdkHome\bin;$env:PATH"

$android = (Resolve-Path (Join-Path $PSScriptRoot '..\android')).Path
Set-Content -Path (Join-Path $android 'local.properties') -Value ("sdk.dir=" + ($sdk -replace '\\', '/')) -Encoding ASCII

$task = if ($Release) { 'assembleRelease' } else { 'assembleDebug' }
Push-Location $android
try {
  & .\gradlew.bat $task --no-daemon
  if ($LASTEXITCODE -ne 0) { throw "gradle $task failed with exit code $LASTEXITCODE" }
  Get-ChildItem (Join-Path $android 'app\build\outputs\apk') -Recurse -Filter *.apk | ForEach-Object { "APK: " + $_.FullName }
} finally {
  Pop-Location
}
