# Creates local sandbox DB `eksathi_local_test` from LOCAL `eksathi-production` only.
# Does NOT touch remote/production hosts.
#
# One-time (as MySQL root):
#   mysql -u root -p < scripts\setup-local-sandbox.sql
#
# Then clone data (as Eksathi):
#   .\scripts\clone-local-test-db.ps1
#
# Or all-in-one with root:
#   .\scripts\clone-local-test-db.ps1 -RootPassword "ROOT_PASSWORD"

param(
  [string]$RootPassword = "",
  [string]$MysqlBin = "C:\mysql\mysql-8.0.44-winx64\bin",
  [string]$DbHost = "127.0.0.1",
  [string]$SourceDb = "eksathi-production",
  [string]$TargetDb = "eksathi_local_test",
  [string]$AppUser = "Eksathi",
  [string]$AppPassword = "Eksathi@1"
)

$ErrorActionPreference = "Stop"
$mysql = Join-Path $MysqlBin "mysql.exe"
$dump = Join-Path $MysqlBin "mysqldump.exe"

if ($RootPassword -ne "") {
  Write-Host "Provisioning user/DB as root on $DbHost..."
  Get-Content (Join-Path $PSScriptRoot "setup-local-sandbox.sql") |
    & $mysql -u root "-p$RootPassword" -h $DbHost
}

Write-Host "Cloning $SourceDb -> $TargetDb (local only)..."
& $dump -u $AppUser "-p$AppPassword" -h $DbHost --single-transaction --routines --triggers --set-gtid-purged=OFF --no-tablespaces $SourceDb |
  & $mysql -u $AppUser "-p$AppPassword" -h $DbHost $TargetDb

Write-Host "Done. Set local .env:"
Write-Host "  DBHOST=127.0.0.1"
Write-Host "  DBUSER=$AppUser"
Write-Host "  DBPASS=$AppPassword"
Write-Host "  DBNAME=$TargetDb"
Write-Host "No git commit. Do not use remote production for tryouts."
