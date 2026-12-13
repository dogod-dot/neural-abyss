# NEURAL ABYSS · DSH 神经网络背景 —— 一键安装
#
# 用法：右键本文件 →「使用 PowerShell 运行」
# 作用：把两个插件复制到 %USERPROFILE%\.dsh\plugins，注册进 desktop profile，
#       然后由你重启 DSH 生效。
# 注意：不修改 DSH 安装目录，不碰任何系统文件。

$ErrorActionPreference = 'Stop'
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$dshHome = Join-Path $env:USERPROFILE '.dsh'
$pluginsDir = Join-Path $dshHome 'plugins'
$profileDir = Join-Path $dshHome 'profiles\desktop'

Write-Host ''
Write-Host '  NEURAL ABYSS · DSH 神经网络背景' -ForegroundColor Cyan
Write-Host '  ------------------------------------' -ForegroundColor DarkGray

$pkgs = @(
  @{ dir = 'dsh-neural-abyss-bg';   name = 'dsh-neural-abyss-bg' },
  @{ dir = 'dsh-neural-live-hook';  name = 'dsh-neural-live-hook' }
)

if (-not (Test-Path $dshHome)) {
  Write-Host '  ✗ 找不到 %USERPROFILE%\.dsh —— 这台机器上还没装过 DSH。' -ForegroundColor Red
  Read-Host '  按回车退出'
  exit 1
}

# 1) 复制插件
New-Item -ItemType Directory -Force -Path $pluginsDir | Out-Null
foreach ($p in $pkgs) {
  $src = Join-Path $here $p.dir
  $dst = Join-Path $pluginsDir $p.dir
  if (-not (Test-Path $src)) { Write-Host "  ✗ 缺少 $($p.dir)，请把整个解压目录一起拷过来" -ForegroundColor Red; Read-Host '按回车退出'; exit 1 }
  if (Test-Path $dst) { Remove-Item -Recurse -Force $dst }
  Copy-Item -Recurse $src $dst
  Write-Host "  ✓ 已复制 $($p.name)" -ForegroundColor Green
}

# 2) 找 DSH 自带的 node / pnpm
$runtimeRoot = Join-Path $dshHome 'dsh-runtimes'
$nodeExe = $null
if (Test-Path $runtimeRoot) {
  $nodeExe = Get-ChildItem $runtimeRoot -Recurse -Filter node.exe -ErrorAction SilentlyContinue |
    Where-Object { $_.FullName -match 'node\\bin\\node\.exe$' } | Select-Object -First 1 -ExpandProperty FullName
}

if (-not $nodeExe) {
  Write-Host ''
  Write-Host '  ! 没找到 DSH 自带的 node，跳过自动注册。' -ForegroundColor Yellow
  Write-Host '    请在 DSH 里手动安装：插件 → 添加 → 选择下面两个文件夹 → 启用 → 重启'
  Write-Host "      $pluginsDir\dsh-neural-abyss-bg"
  Write-Host "      $pluginsDir\dsh-neural-live-hook"
  Read-Host '  按回车退出'
  exit 0
}

$pnpmCjs = Get-ChildItem $runtimeRoot -Recurse -Filter 'pnpm.cjs' -ErrorAction SilentlyContinue |
  Select-Object -First 1 -ExpandProperty FullName

if (-not $pnpmCjs) {
  Write-Host '  ! 没找到 pnpm.cjs，跳过自动注册（手动安装方式见上）。' -ForegroundColor Yellow
  Read-Host '按回车退出'
  exit 0
}

# 3) 写进 profile 的 package.json（link 依赖 + bundle 列表）
$profilePkg = Join-Path $profileDir 'package.json'
if (-not (Test-Path $profilePkg)) {
  Write-Host "  ✗ 找不到 $profilePkg" -ForegroundColor Red
  Read-Host '按回车退出'
  exit 1
}

Copy-Item $profilePkg "$profilePkg.neural-bak" -Force
$json = Get-Content $profilePkg -Raw | ConvertFrom-Json
if (-not $json.dependencies) { $json | Add-Member -MemberType NoteProperty -Name dependencies -Value ([pscustomobject]@{}) }
if (-not $json.dsh)        { $json | Add-Member -MemberType NoteProperty -Name dsh -Value ([pscustomobject]@{}) }
if (-not $json.dsh.profile) { $json.dsh | Add-Member -MemberType NoteProperty -Name profile -Value ([pscustomobject]@{}) }
if (-not $json.dsh.profile.bundles) { $json.dsh.profile | Add-Member -MemberType NoteProperty -Name bundles -Value @() }

foreach ($p in $pkgs) {
  $linkPath = (Join-Path $pluginsDir $p.dir).Replace('\', '/')
  $json.dependencies | Add-Member -MemberType NoteProperty -Name $p.name -Value ("link:" + $linkPath) -Force
  if ($json.dsh.profile.bundles -notcontains $p.name) {
    $json.dsh.profile.bundles = @($json.dsh.profile.bundles) + $p.name
  }
}
$json | ConvertTo-Json -Depth 12 | Set-Content -Path $profilePkg -Encoding UTF8
Write-Host '  ✓ 已写入 profile 配置（原文件备份为 package.json.neural-bak）' -ForegroundColor Green

# 4) 安装依赖
Write-Host '  ... 安装依赖（约 5 秒）' -ForegroundColor DarkGray
Push-Location $profileDir
try {
  & $nodeExe $pnpmCjs install --prefer-offline 2>&1 | ForEach-Object { "    $_" }
} finally {
  Pop-Location
}

Write-Host ''
Write-Host '  ✓ 装好了。现在请【重启 DSH】（关掉窗口重开）。' -ForegroundColor Cyan
Write-Host '    重启后右下角出现 Neural BG 按钮即成功；右键它可调亮度/画质。' -ForegroundColor Gray
Write-Host '    看不到的话，浏览器里打开 http://127.0.0.1:7788/health 应返回 {"ok":true,...}' -ForegroundColor DarkGray
Write-Host ''
Read-Host '  按回车退出'
