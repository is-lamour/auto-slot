# Pre-commit check from PowerShell: runs scripts/check.sh in Git Bash.
#   .\scripts\check.ps1              # everything
#   .\scripts\check.ps1 --backend    # ruff + pytest only
#   .\scripts\check.ps1 --frontend   # typecheck + vitest + build only
# ASCII only on purpose: Windows PowerShell 5.1 misreads UTF-8 without a BOM.

$git = Get-Command git -ErrorAction SilentlyContinue
if (-not $git) {
    Write-Host "git not found in PATH." -ForegroundColor Red
    exit 1
}
# Git for Windows: <root>\cmd\git.exe -> <root>\bin\bash.exe. A bare "bash" may resolve to WSL.
$bash = Join-Path (Split-Path (Split-Path $git.Source -Parent) -Parent) "bin\bash.exe"
if (-not (Test-Path $bash)) {
    Write-Host "Git Bash not found at $bash." -ForegroundColor Red
    exit 1
}

[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Push-Location (Split-Path $PSScriptRoot -Parent)
try {
    & $bash "scripts/check.sh" @args
    $rc = $LASTEXITCODE
} finally {
    Pop-Location
}
exit $rc
