# 推送到 GitHub（需要一次授权）
# 用法：右键 → 使用 PowerShell 运行
$ErrorActionPreference = 'Stop'
$repoDir = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $repoDir

$gcm = "C:\Program Files\Git\ucrt64\bin\git-credential-manager.exe"
if (-not (Test-Path $gcm)) { $gcm = $null }

# 1) 取 token（会弹一次 GitHub 授权窗口）
$tmpIn = Join-Path $env:TEMP 'cred_in.txt'
"protocol=https`nhost=github.com`n`n" | Out-File -Encoding ascii $tmpIn
$tok = $null
if ($gcm) {
  $out = & "$env:ComSpec" /c "`"$gcm`" get < `"$tmpIn`""
  $tok = ($out | Select-String '^password=(.*)$').Matches.Groups[1].Value
}

# 2) 建仓库（已存在则跳过）
if ($tok) {
  $json = '{"name":"neural-abyss","description":"Real-time LLM inference visualizer: a WebGL2 deep-space neural tunnel driven by real agent events. Standalone page, or a full-window background for DeepSeek Harness.","private":false}'
  $json | Out-File -Encoding utf8 -NoNewline (Join-Path $env:TEMP 'repo.json')
  & curl.exe -sS -m 40 -X POST "https://api.github.com/user/repos" `
    -H "Authorization: token $tok" -H "User-Agent: dsh" `
    -H "Accept: application/vnd.github+json" -H "Content-Type: application/json" `
    --data-binary "@$(Join-Path $env:TEMP 'repo.json')" | Out-Null
}

# 3) 推（走 SSH，不需要 token）
git remote remove origin 2>$null
git remote add origin git@github.com:dogod-dot/neural-abyss.git
git branch -M main
git push -u origin main

Write-Host ''
Write-Host '  完成 → https://github.com/dogod-dot/neural-abyss' -ForegroundColor Cyan
Read-Host '按回车退出'
