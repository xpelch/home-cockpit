param(
    [string]$InstallDir = "$env:LOCALAPPDATA\Programs\home-cockpit"
)

$ErrorActionPreference = "Stop"
$RepoRoot = Split-Path -Parent $PSScriptRoot

Write-Host "Building web bundle..."
Push-Location $RepoRoot
try {
    if (-not (Test-Path (Join-Path $RepoRoot "web\node_modules"))) {
        npm --prefix web ci
        if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
    }
    npm --prefix web run build
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

    New-Item -ItemType Directory -Force -Path $InstallDir | Out-Null
    $TargetExe = Join-Path $InstallDir "home-cockpit.exe"

    Write-Host "Building home-cockpit binary -> $TargetExe"
    go build -o $TargetExe ./cmd/home-cockpit
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

    Write-Host "Installed: $TargetExe"
    $UserPath = [Environment]::GetEnvironmentVariable("Path", "User")
    if (-not ($UserPath -split ';' | Where-Object { $_.TrimEnd('\') -ieq $InstallDir.TrimEnd('\') })) {
        Write-Host ""
        Write-Host "Tip: add $InstallDir to your user PATH so 'home-cockpit' works from any home-repo:"
        Write-Host "  `$p = [Environment]::GetEnvironmentVariable('Path', 'User'); [Environment]::SetEnvironmentVariable('Path', `"`$p;$InstallDir`", 'User')"
    }
}
finally {
    Pop-Location
}
