# Builds a clean deploy folder for Azure App Service
$ErrorActionPreference = "Stop"
$target = "C:\workload-deploy"

if (Test-Path $target) { Remove-Item $target -Recurse -Force }
New-Item $target -ItemType Directory | Out-Null

Copy-Item "$PSScriptRoot\requirements.txt" $target
Copy-Item "$PSScriptRoot\backend" $target -Recurse
Get-ChildItem $target -Recurse -Directory -Filter "__pycache__" | Remove-Item -Recurse -Force

Write-Host "Deploy folder ready: $target"
