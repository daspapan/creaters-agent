<#
.SYNOPSIS
  Print the sha256 of every model listed in infra\comfy\models.yaml.

.DESCRIPTION
  After downloading each model from its official page:
    1. run this script
    2. compare each hash with the SHA256 shown on the download page
    3. paste the hash into models.yaml, commit, and set COMFY_MODELS_DIR in the gateway .env

      .\infra\windows\hash-models.ps1 -ModelsDir "C:\Users\<you>\Documents\ComfyUI\models"

  Hashing several GB takes a minute per file.
#>
param([Parameter(Mandatory = $true)] [string] $ModelsDir)

$Manifest = Join-Path $PSScriptRoot "..\comfy\models.yaml"
$files = Select-String -Path $Manifest -Pattern "^\s*-\s*file:\s*(.+)$" | ForEach-Object { $_.Matches[0].Groups[1].Value.Trim() }

foreach ($file in $files) {
  $path = Join-Path $ModelsDir $file
  if (Test-Path $path) {
    $hash = (Get-FileHash $path -Algorithm SHA256).Hash.ToLower()
    Write-Host "$file`n    sha256: `"$hash`""
  } else {
    Write-Host "$file`n    (not found at $path)" -ForegroundColor Yellow
  }
}
