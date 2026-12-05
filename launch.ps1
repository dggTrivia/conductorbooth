param([switch]$NoBrowser, [switch]$PrintUrl)
$ErrorActionPreference = 'Stop'
$project = $PSScriptRoot
function Test-MovieServer {
    try {
        $health = Invoke-RestMethod "$url/api/health" -TimeoutSec 2
        return $health.app -eq 'movie-requests'
    } catch {
        return $false
    }
}
try {
    Push-Location -LiteralPath $project
    try {
        $nodePath = Join-Path $project 'runtime\node.exe'
        if (-not (Test-Path -LiteralPath $nodePath)) {
            $nodePath = Join-Path $env:LOCALAPPDATA 'Programs\MovieRequests\node.exe'
        }
        if (-not (Test-Path -LiteralPath $nodePath)) {
            $nodeCommand = Get-Command node.exe -ErrorAction SilentlyContinue
            $nodePath = if ($nodeCommand) { $nodeCommand.Source } else { $null }
        }
        if (-not $nodePath) {
            $nodePaths = @(
                "$env:ProgramFiles\nodejs\node.exe",
                "$env:LOCALAPPDATA\Programs\nodejs\node.exe"
            )
            $nodePath = $nodePaths | Where-Object { Test-Path -LiteralPath $_ } | Select-Object -First 1
        }
        if (-not $nodePath) { throw 'Install Node.js 24 or newer to run Movie Requests.' }
        $nodeVersion = & $nodePath -p 'process.versions.node.split(String.fromCharCode(46))[0]'
        if ($LASTEXITCODE -ne 0 -or [int]$nodeVersion -lt 24) { throw 'Install Node.js 24 or newer to run Movie Requests.' }
        $configuredPort = & $nodePath --env-file-if-exists=.env -p 'process.env.PORT ?? 18831'
        if ($LASTEXITCODE -ne 0) { throw 'Movie Requests could not read .env.' }
    } finally { Pop-Location }
    $port = 0
    if (-not [int]::TryParse([string]$configuredPort, [ref]$port) -or $port -lt 1024 -or $port -gt 65535) {
        throw 'Set PORT to a number between 1024 and 65535.'
    }
    $url = "http://127.0.0.1:$port"
    if ($PrintUrl) { Write-Output $url; return }

    if (Test-MovieServer) {
        if (-not $NoBrowser) { Start-Process "$url/" }
        Write-Host "Movie Requests is already running at $url/. Use its original terminal to stop it."
        return
    }
    $Host.UI.RawUI.WindowTitle = 'Movie Requests'
    Write-Host 'Press Ctrl+C or close this terminal to stop Movie Requests.'
    $browserJob = $null
    if (-not $NoBrowser) {
        $browserJob = Start-Job -ArgumentList $url -ScriptBlock {
            param($appUrl)
            for ($attempt = 0; $attempt -lt 40; $attempt++) {
                try { $health = Invoke-RestMethod "$appUrl/api/health" -TimeoutSec 1 } catch { $health = $null }
                if ($health.app -eq 'movie-requests') {
                    Start-Process "$appUrl/"
                    return
                }
                Start-Sleep -Milliseconds 250
            }
        }
    }
    Push-Location -LiteralPath $project
    try {
        & $nodePath --env-file-if-exists=.env server.js
        $serverExit = $LASTEXITCODE
    } finally {
        Pop-Location
        if ($browserJob) { Remove-Job -Job $browserJob -Force }
    }
    exit $serverExit
} catch {
    Write-Host $_.Exception.Message -ForegroundColor Red
    exit 1
}
