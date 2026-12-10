# 把 Web 端构建产物同步到 Capacitor 的 www/ 目录
# 用法：powershell -ExecutionPolicy Bypass -File mobile\scripts\prepare-www.ps1
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
Push-Location $root
try {
  # npm 的进度写在 stderr，成败只看退出码；显式判断，失败时给出中文原因。
  npm run build -w web
  if ($LASTEXITCODE -ne 0) { throw "web 构建失败（退出码 $LASTEXITCODE）" }
  $dist = Join-Path $root 'web\dist'
  $www = Join-Path $root 'mobile\www'
  if (-not (Test-Path $dist)) { throw "未找到构建产物：$dist" }
  New-Item -ItemType Directory -Force -Path $www | Out-Null
  robocopy $dist $www /MIR /NFL /NDL /NJH /NJS /NP | Out-Null
  if ($LASTEXITCODE -ge 8) { throw "robocopy 失败，退出码 $LASTEXITCODE" }
  # web/dist/download 是给浏览器下载安装包用的静态文件，
  # 打进 App 本体就成了"包中包"（每个版本会把上一个版本再塞进去，约 3 MB）。
  $nested = Join-Path $www 'download'
  if (Test-Path $nested) { Remove-Item $nested -Recurse -Force }
  $count = (Get-ChildItem $www -Recurse -File | Measure-Object).Count
  Write-Host "已同步 $count 个文件到 mobile\www"
} finally {
  Pop-Location
}
