# NEURAL ABYSS 路 DSH 绁炵粡缃戠粶鑳屾櫙 鈥斺€?涓€閿畨瑁?#
# 鐢ㄦ硶锛氬彸閿湰鏂囦欢 鈫掋€屼娇鐢?PowerShell 杩愯銆?# 浣滅敤锛氭妸涓や釜鎻掍欢澶嶅埗鍒?%USERPROFILE%\.dsh\plugins锛屾敞鍐岃繘 desktop profile锛?#       鐒跺悗鐢变綘閲嶅惎 DSH 鐢熸晥銆?# 娉ㄦ剰锛氫笉淇敼 DSH 瀹夎鐩綍锛屼笉纰颁换浣曠郴缁熸枃浠躲€?
$ErrorActionPreference = 'Stop'
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$dshHome = Join-Path $env:USERPROFILE '.dsh'
$pluginsDir = Join-Path $dshHome 'plugins'
$profileDir = Join-Path $dshHome 'profiles\desktop'

Write-Host ''
Write-Host '  NEURAL ABYSS 路 DSH 绁炵粡缃戠粶鑳屾櫙' -ForegroundColor Cyan
Write-Host '  ------------------------------------' -ForegroundColor DarkGray

$pkgs = @(
  @{ dir = 'dsh-neural-abyss-bg';   name = 'dsh-neural-abyss-bg' },
  @{ dir = 'dsh-neural-live-hook';  name = 'dsh-neural-live-hook' }
)

if (-not (Test-Path $dshHome)) {
  Write-Host '  鉁?鎵句笉鍒?%USERPROFILE%\.dsh 鈥斺€?杩欏彴鏈哄櫒涓婅繕娌¤杩?DSH銆? -ForegroundColor Red
  Read-Host '  鎸夊洖杞﹂€€鍑?
  exit 1
}

# 1) 澶嶅埗鎻掍欢
New-Item -ItemType Directory -Force -Path $pluginsDir | Out-Null
foreach ($p in $pkgs) {
  $src = Join-Path $here $p.dir
  if (-not (Test-Path $src)) { $src = Join-Path (Join-Path $here '..\plugins') $p.dir }
  if (-not (Test-Path $src)) { $src = Join-Path (Split-Path -Parent $here) ('plugins\' + $p.dir) }
  $dst = Join-Path $pluginsDir $p.dir
  if (-not (Test-Path $src)) { Write-Host "  鉁?缂哄皯 $($p.dir)锛岃鎶婃暣涓В鍘嬬洰褰曚竴璧锋嫹杩囨潵" -ForegroundColor Red; Read-Host '鎸夊洖杞﹂€€鍑?; exit 1 }
  if (Test-Path $dst) { Remove-Item -Recurse -Force $dst }
  Copy-Item -Recurse $src $dst
  Write-Host "  鉁?宸插鍒?$($p.name)" -ForegroundColor Green
}

# 2) 鎵?DSH 鑷甫鐨?node / pnpm
$runtimeRoot = Join-Path $dshHome 'dsh-runtimes'
$nodeExe = $null
if (Test-Path $runtimeRoot) {
  $nodeExe = Get-ChildItem $runtimeRoot -Recurse -Filter node.exe -ErrorAction SilentlyContinue |
    Where-Object { $_.FullName -match 'node\\bin\\node\.exe$' } | Select-Object -First 1 -ExpandProperty FullName
}

if (-not $nodeExe) {
  Write-Host ''
  Write-Host '  ! 娌℃壘鍒?DSH 鑷甫鐨?node锛岃烦杩囪嚜鍔ㄦ敞鍐屻€? -ForegroundColor Yellow
  Write-Host '    璇峰湪 DSH 閲屾墜鍔ㄥ畨瑁咃細鎻掍欢 鈫?娣诲姞 鈫?閫夋嫨涓嬮潰涓や釜鏂囦欢澶?鈫?鍚敤 鈫?閲嶅惎'
  Write-Host "      $pluginsDir\dsh-neural-abyss-bg"
  Write-Host "      $pluginsDir\dsh-neural-live-hook"
  Read-Host '  鎸夊洖杞﹂€€鍑?
  exit 0
}

$pnpmCjs = Get-ChildItem $runtimeRoot -Recurse -Filter 'pnpm.cjs' -ErrorAction SilentlyContinue |
  Select-Object -First 1 -ExpandProperty FullName

if (-not $pnpmCjs) {
  Write-Host '  ! 娌℃壘鍒?pnpm.cjs锛岃烦杩囪嚜鍔ㄦ敞鍐岋紙鎵嬪姩瀹夎鏂瑰紡瑙佷笂锛夈€? -ForegroundColor Yellow
  Read-Host '鎸夊洖杞﹂€€鍑?
  exit 0
}

# 3) 鍐欒繘 profile 鐨?package.json锛坙ink 渚濊禆 + bundle 鍒楄〃锛?$profilePkg = Join-Path $profileDir 'package.json'
if (-not (Test-Path $profilePkg)) {
  Write-Host "  鉁?鎵句笉鍒?$profilePkg" -ForegroundColor Red
  Read-Host '鎸夊洖杞﹂€€鍑?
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
Write-Host '  鉁?宸插啓鍏?profile 閰嶇疆锛堝師鏂囦欢澶囦唤涓?package.json.neural-bak锛? -ForegroundColor Green

# 4) 瀹夎渚濊禆
Write-Host '  ... 瀹夎渚濊禆锛堢害 5 绉掞級' -ForegroundColor DarkGray
Push-Location $profileDir
try {
  & $nodeExe $pnpmCjs install --prefer-offline 2>&1 | ForEach-Object { "    $_" }
} finally {
  Pop-Location
}

Write-Host ''
Write-Host '  鉁?瑁呭ソ浜嗐€傜幇鍦ㄨ銆愰噸鍚?DSH銆戯紙鍏虫帀绐楀彛閲嶅紑锛夈€? -ForegroundColor Cyan
Write-Host '    閲嶅惎鍚庡彸涓嬭鍑虹幇 Neural BG 鎸夐挳鍗虫垚鍔燂紱鍙抽敭瀹冨彲璋冧寒搴?鐢昏川銆? -ForegroundColor Gray
Write-Host '    鐪嬩笉鍒扮殑璇濓紝娴忚鍣ㄩ噷鎵撳紑 http://127.0.0.1:7788/health 搴旇繑鍥?{"ok":true,...}' -ForegroundColor DarkGray
Write-Host ''
Read-Host '  鎸夊洖杞﹂€€鍑?

