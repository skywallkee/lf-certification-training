# Removes the sample logins, the sample analytics cohort and the sample discussions from the running stack's
# database right away (scripts/remove-sample-data.sql). Run it in PowerShell from the repository folder:
#
#   powershell -ExecutionPolicy Bypass -File scripts\remove-sample-data.ps1
#
# The setup job does the same on its next start, so this is only needed to clean up without rebuilding.
$ErrorActionPreference = "Stop"
Set-Location (Join-Path $PSScriptRoot "..")
# The SQL goes in through the pipe: PowerShell 5.1 mangles quotes in arguments passed to native programs.
Get-Content -Raw scripts\remove-sample-data.sql | docker compose exec -T postgres psql -U postgres -d lfct -v ON_ERROR_STOP=1
if ($LASTEXITCODE -ne 0) { throw "psql failed with exit code $LASTEXITCODE" }
