<#
.SYNOPSIS
  One-time setup of the render node on the ASUS Vivobook (RTX 4050, Windows 11).

.DESCRIPTION
  Run in an ELEVATED PowerShell (Run as administrator) from the repo folder:

      Set-ExecutionPolicy -Scope Process Bypass
      .\infra\windows\setup.ps1 -MacIp 192.168.1.20

  What it does (each step is safe to repeat):
    1. checks Node 22, pnpm, Git and ComfyUI Desktop are installed
    2. installs the repo's packages and builds the render gateway
    3. creates apps\comfy-gateway\.env from the example (you paste the token)
    4. installs the gateway as a Windows service with NSSM (starts at boot)
    5. adds a firewall rule: port 7860 from the Mac's IP only
    6. sets the power plan so the laptop never sleeps on AC power

  It does NOT install ComfyUI, models or Grafana Alloy: see docs\setup-windows.md.
#>
param(
  [Parameter(Mandatory = $true)] [string] $MacIp,
  [int] $Port = 7860,
  [string] $ServiceName = "KidsComfyGateway"
)

$ErrorActionPreference = "Stop"
$RepoRoot = Resolve-Path (Join-Path $PSScriptRoot "..\..")
$GatewayDir = Join-Path $RepoRoot "apps\comfy-gateway"
$LogDir = "C:\kids-agent\logs"

function Say($text) { Write-Host "`n==> $text" -ForegroundColor Cyan }

# 1. Prerequisites ---------------------------------------------------------------
Say "Checking prerequisites"
foreach ($tool in @("node", "pnpm", "git", "nssm")) {
  if (-not (Get-Command $tool -ErrorAction SilentlyContinue)) {
    Write-Host "Missing: $tool. Install it first (winget install OpenJS.NodeJS.LTS / pnpm.pnpm / Git.Git / NSSM.NSSM)." -ForegroundColor Red
    exit 1
  }
}
$nodeMajor = [int]((node --version).TrimStart("v").Split(".")[0])
if ($nodeMajor -lt 22) { Write-Host "Node 22 or newer is required (found $(node --version))." -ForegroundColor Red; exit 1 }

# Line endings: workflow hashes must match the Mac's byte for byte (see .gitattributes).
git -C $RepoRoot config core.autocrlf false

# 2. Install and build ------------------------------------------------------------------
Say "Installing packages and building the gateway"
Push-Location $RepoRoot
pnpm install --frozen-lockfile
pnpm --filter "@kids/comfy-gateway" build
Pop-Location

# 3. .env ---------------------------------------------------------------------------------
$EnvFile = Join-Path $GatewayDir ".env"
if (-not (Test-Path $EnvFile)) {
  Copy-Item (Join-Path $GatewayDir ".env.example") $EnvFile
  (Get-Content $EnvFile) -replace "^ALLOWED_IPS=.*", "ALLOWED_IPS=$MacIp" | Set-Content $EnvFile
  Write-Host "Created $EnvFile. Paste COMFY_GATEWAY_TOKEN from the Mac's .env into GATEWAY_TOKEN, then rerun this script." -ForegroundColor Yellow
  exit 0
}

# 4. Windows service with NSSM ---------------------------------------------------------------
Say "Installing the gateway as a Windows service ($ServiceName)"
New-Item -ItemType Directory -Force -Path $LogDir | Out-Null
$node = (Get-Command node).Source
$entry = Join-Path $GatewayDir "dist\index.js"

if (-not (Get-Service $ServiceName -ErrorAction SilentlyContinue)) {
  nssm install $ServiceName $node "--env-file=`"$EnvFile`" `"$entry`""
}
nssm set $ServiceName AppDirectory $GatewayDir
nssm set $ServiceName AppEnvironmentExtra "REPO_ROOT=$RepoRoot"
nssm set $ServiceName AppStdout (Join-Path $LogDir "gateway.log")
nssm set $ServiceName AppStderr (Join-Path $LogDir "gateway.log")
nssm set $ServiceName AppRotateFiles 1
nssm set $ServiceName AppRotateBytes 10485760
nssm set $ServiceName Start SERVICE_AUTO_START
nssm restart $ServiceName

# 5. Firewall: only the Mac may call the gateway ------------------------------------------------
Say "Firewall rule: TCP $Port from $MacIp only"
Get-NetFirewallRule -DisplayName "Kids render gateway" -ErrorAction SilentlyContinue | Remove-NetFirewallRule
New-NetFirewallRule -DisplayName "Kids render gateway" -Direction Inbound -Protocol TCP `
  -LocalPort $Port -RemoteAddress $MacIp -Action Allow -Profile Private | Out-Null

# 6. Power: never sleep on AC, lid close does nothing ------------------------------------------------
Say "Power settings (plugged in: never sleep, lid close does nothing)"
powercfg /change standby-timeout-ac 0
powercfg /change hibernate-timeout-ac 0
powercfg /setacvalueindex SCHEME_CURRENT SUB_BUTTONS LIDACTION 0
powercfg /setactive SCHEME_CURRENT

Say "Done. Check: Invoke-RestMethod http://localhost:$Port/metrics"
Write-Host "Remember: Windows Update > Advanced options > Active hours, so it never restarts mid-render."
