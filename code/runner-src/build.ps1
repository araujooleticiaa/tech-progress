# Builds the Code Gym C# runner and copies it to code\runner\_framework
$ErrorActionPreference = "Stop"
$here = $PSScriptRoot
$pub  = Join-Path $here "bin\publish"
dotnet publish (Join-Path $here "CodeRunner.csproj") -c Release -o $pub
if ($LASTEXITCODE -ne 0) { throw "dotnet publish failed" }
$dest = Join-Path $here "..\runner"
if (Test-Path $dest) { Remove-Item $dest -Recurse -Force }
New-Item -ItemType Directory $dest | Out-Null
Copy-Item (Join-Path $pub "wwwroot\_framework") (Join-Path $dest "_framework") -Recurse
Get-ChildItem $dest -Recurse -Include *.br,*.gz | Remove-Item -Force
$mb = [math]::Round(((Get-ChildItem $dest -Recurse | Measure-Object Length -Sum).Sum / 1MB), 1)
Write-Host "OK - code\runner\_framework ($mb MB)" -ForegroundColor Green
