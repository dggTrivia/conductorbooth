[CmdletBinding()]
param()

$ErrorActionPreference = 'Stop'
$project = Split-Path -Parent $PSScriptRoot
$nodeVersion = '24.23.0'
$nodeArchive = "node-v$nodeVersion-win-x64.zip"
$nodeBase = "https://nodejs.org/dist/v$nodeVersion"
$releasePath = Join-Path $project 'dist'
$work = Join-Path ([System.IO.Path]::GetTempPath()) ('conductors-booth-build-' + [guid]::NewGuid().ToString('N'))
$bundle = Join-Path $work 'Conductors Booth'
$runtime = Join-Path $bundle 'runtime'

# This list is the complete payload. Local environment files and app data are outside it.
$appFiles = @(
    '.env.example', 'README.md', 'package.json', 'server.js', 'private-store.js',
    'rules.js', 'session.js', 'integrations.js', 'blind-booking.js', 'public-movies.js',
    'chat-poll.js', 'public/chat-polls.html', 'public/chat-poll-overlay.html', 'public/chat-polls.js', 'public/chat-polls.css',
    'demo.js', 'demo-bank.js', 'showcase.js', 'start.bat', 'launch.ps1', 'public/index.html',
    'public/overlay.html', 'public/style.css', 'public/host.js', 'public/overlay.js',
    'public/sfb7.html', 'public/sfb7.js', 'public/sfb7.css',
    'public/shared.js', 'public/showcase.html', 'public/showcase.js', 'public/showcase.css',
    'docs/screenshots/download-windows.png', 'docs/screenshots/host.png',
    'docs/screenshots/default-requests.png', 'docs/screenshots/default-runoff.png',
    'docs/screenshots/default-winner.png', 'docs/screenshots/wheel.png',
    'docs/screenshots/marbles-glass.png', 'docs/screenshots/overlay-showcase.png', 'docs/screenshots/default-wheel-mode.png'
)

try {
    New-Item -ItemType Directory -Path $runtime -Force | Out-Null
    foreach ($relative in $appFiles) {
        $source = Join-Path $project $relative
        $destination = Join-Path $bundle $relative
        New-Item -ItemType Directory -Path (Split-Path -Parent $destination) -Force | Out-Null
        Copy-Item -LiteralPath $source -Destination $destination
    }
    Rename-Item -LiteralPath (Join-Path $bundle 'start.bat') -NewName 'Start Conductors Booth.bat'

    $archive = Join-Path $work $nodeArchive
    $checksums = Invoke-RestMethod -Uri "$nodeBase/SHASUMS256.txt"
    $pattern = '(?m)^([0-9a-f]{64})[ \t]+' + [regex]::Escape($nodeArchive) + '\r?$'
    $entry = [regex]::Match($checksums, $pattern)
    if (-not $entry.Success) { throw 'The official Node checksum list does not include the Windows archive.' }
    Invoke-WebRequest -Uri "$nodeBase/$nodeArchive" -OutFile $archive
    if ((Get-FileHash -Algorithm SHA256 -LiteralPath $archive).Hash -ne $entry.Groups[1].Value) {
        throw 'The Windows Node download did not match the official checksum.'
    }
    Expand-Archive -LiteralPath $archive -DestinationPath (Join-Path $work 'node')
    $nodeFolder = Join-Path $work "node/node-v$nodeVersion-win-x64"
    foreach ($file in @('node.exe','LICENSE')) {
        Copy-Item -LiteralPath (Join-Path $nodeFolder $file) -Destination $runtime
    }
    $bundledNode = Join-Path $runtime 'node.exe'
    if ((& $bundledNode --version) -ne "v$nodeVersion" -or $LASTEXITCODE -ne 0) {
        throw 'The bundled Node executable did not start.'
    }
    & $bundledNode --check (Join-Path $bundle 'server.js')
    if ($LASTEXITCODE -ne 0) { throw 'The bundled server failed its syntax check.' }

    New-Item -ItemType Directory -Path $releasePath -Force | Out-Null
    $output = Join-Path $releasePath 'Conductors-Booth-Windows-x64.zip'
    Compress-Archive -LiteralPath $bundle -DestinationPath $output -Force
    $hash = (Get-FileHash -Algorithm SHA256 -LiteralPath $output).Hash.ToLowerInvariant()
    "$hash  Conductors-Booth-Windows-x64.zip" | Set-Content -LiteralPath "$output.sha256" -Encoding ascii
    Write-Host "Built $output"
} finally {
    $tmpRoot = [System.IO.Path]::GetFullPath([System.IO.Path]::GetTempPath()).TrimEnd('\','/')
    if (Test-Path -LiteralPath $work) {
        $resolved = (Resolve-Path -LiteralPath $work).Path
        if ((Split-Path -Parent $resolved) -eq $tmpRoot -and (Split-Path -Leaf $resolved) -match '^conductors-booth-build-[0-9a-f]{32}$') {
            Remove-Item -LiteralPath $resolved -Recurse -Force
        }
    }
}
