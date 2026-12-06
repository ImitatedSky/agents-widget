# One-shot install: npm packages, Electron binary, focus-wt.exe and config.json (click a bubble to jump back).
# Safe to re-run. Usage: powershell -ExecutionPolicy Bypass -File tools\install.ps1
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot
$data = Join-Path $HOME '.claude\agents-widget'
New-Item -ItemType Directory -Force $data | Out-Null

# 1. packages; Electron's postinstall sometimes skips the binary download (proxy, npm settings), so check and retry
Push-Location (Join-Path $root 'desktop')
try {
  npm install --no-fund --no-audit
  if (-not (Test-Path 'node_modules\electron\dist\electron.exe')) { node node_modules\electron\install.js }
  if (-not (Test-Path 'node_modules\electron\dist\electron.exe')) { throw 'Electron download failed. Behind a proxy: set HTTPS_PROXY and NODE_USE_ENV_PROXY=1, then re-run.' }
} finally { Pop-Location }

# 2. focus-wt.exe, built with the C# compiler that ships with .NET Framework (csc resolves WPF\ refs from its own folder)
$exe = Join-Path $data 'focus-wt.exe'
$csc = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
Push-Location (Split-Path $csc)
try {
  & $csc /nologo /target:winexe "/out:$exe" /r:WPF\UIAutomationClient.dll /r:WPF\UIAutomationTypes.dll /r:WPF\WindowsBase.dll (Join-Path $root 'tools\focus-wt.cs')
  if ($LASTEXITCODE) { throw 'Building focus-wt.exe failed' }
} finally { Pop-Location }

# 3. config.json (UTF-8 without BOM); keep an existing one
$cfg = Join-Path $data 'config.json'
if (-not (Test-Path $cfg)) {
  $e = $exe -replace '\\', '/'
  $json = @"
{
  "claude-vscode": ["$e", "{title}", "vscode://anthropic.claude-code/open?session={id}"],
  "cli": ["$e", "{title}"],
  "front": ["$e", "{title}", "--front"]
}
"@
  [IO.File]::WriteAllText($cfg, $json, (New-Object Text.UTF8Encoding $false))
}
'agents-widget installed. Open a new Claude Code session to start the avatar.'
