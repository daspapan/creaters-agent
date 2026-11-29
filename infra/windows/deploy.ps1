<#
.SYNOPSIS
  Update the Vivobook to the latest commit and restart the render gateway.

.DESCRIPTION
  Run after every change that touches the gateway, packages/contracts or a
  workflow in infra\comfy\workflows (the Mac refuses renders when workflow
  hashes differ, so both laptops must be on the same commit).

      .\infra\windows\deploy.ps1
#>
param([string] $ServiceName = "KidsComfyGateway")

$ErrorActionPreference = "Stop"
$RepoRoot = Resolve-Path (Join-Path $PSScriptRoot "..\..")

Push-Location $RepoRoot
try {
  git pull --ff-only
  pnpm install --frozen-lockfile
  pnpm --filter "@kids/comfy-gateway" build
} finally {
  Pop-Location
}

nssm restart $ServiceName
Start-Sleep -Seconds 3

# Show the workflow hashes so you can compare them with the Mac's if something is off.
Get-ChildItem (Join-Path $RepoRoot "infra\comfy\workflows\*.json") | ForEach-Object {
  "{0}  {1}" -f (Get-FileHash $_.FullName -Algorithm SHA256).Hash.ToLower(), $_.BaseName
}
Write-Host "Gateway restarted on commit $(git -C $RepoRoot rev-parse --short HEAD)." -ForegroundColor Green
