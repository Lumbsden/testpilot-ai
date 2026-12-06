$ErrorActionPreference = 'Stop'
$projectRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
. (Join-Path $PSScriptRoot 'TestPilot.Common.ps1')
$port = Get-TestPilotPort -ProjectRoot $projectRoot

$healthUri = "http://127.0.0.1:$port/api/health"
$existing = $null
try {
    $existing = Invoke-RestMethod -Uri $healthUri -TimeoutSec 5
} catch {}
if ($existing.status -eq 'ok' -and $existing.provider -eq 'ollama') {
    Write-Host "LUMBSDEN | TestPilot AI v$($existing.version) ya está disponible en http://127.0.0.1:$port"
    return
}

$client = [System.Net.Sockets.TcpClient]::new()
$portInUse = $false
try {
    $connect = $client.BeginConnect('127.0.0.1', $port, $null, $null)
    if ($connect.AsyncWaitHandle.WaitOne(300)) {
        try {
            $client.EndConnect($connect)
            $portInUse = $true
        } catch {}
    }
} finally {
    $client.Dispose()
}
if ($portInUse) {
    throw "El puerto $port está ocupado por un servicio distinto de TestPilot AI. No se detuvo ningún proceso."
}

$entry = Join-Path $projectRoot 'server\index.mjs'
$distribution = Join-Path $projectRoot 'dist\index.html'
if (-not (Test-Path $distribution)) {
    throw 'No existe dist\index.html. Ejecuta primero .\scripts\Install-TestPilot.ps1 o npm run build.'
}

$dataDirectory = Join-Path $env:LOCALAPPDATA 'TestPilotAI'
$null = New-Item -ItemType Directory -Path $dataDirectory -Force
$pidPath = Join-Path $dataDirectory 'server.pid.json'
if (Test-Path $pidPath) {
    $stored = Get-Content $pidPath -Raw | ConvertFrom-Json
    $process = Get-Process -Id ([int]$stored.pid) -ErrorAction SilentlyContinue
    if ($process) {
        throw 'Hay un proceso previo registrado. Ejecuta Diagnose-TestPilot.ps1 antes de iniciar otra instancia.'
    }
    Remove-Item -LiteralPath $pidPath
}

if (-not $env:POSTMAN_CLI_ENTRY -and
    (Get-Command npm -ErrorAction SilentlyContinue)) {
    $npmRoot = (npm root -g).Trim()
    $candidate = Join-Path $npmRoot 'postman-cli\bin\postman.js'
    if (Test-Path $candidate) {
        $env:POSTMAN_CLI_ENTRY = $candidate
    }
}

$node = (Get-Command node).Source
$process = Start-Process -FilePath $node `
    -ArgumentList @("`"$entry`"") `
    -WorkingDirectory $projectRoot `
    -WindowStyle Hidden `
    -PassThru
@{
    pid = $process.Id
    projectRoot = $projectRoot
    startedAt = [DateTime]::UtcNow.ToString('o')
} | ConvertTo-Json | Set-Content -LiteralPath $pidPath -Encoding UTF8

for ($attempt = 0; $attempt -lt 30; $attempt++) {
    Start-Sleep -Milliseconds 500
    try {
        $health = Invoke-RestMethod -Uri $healthUri -TimeoutSec 5
        if ($health.status -eq 'ok' -and $health.provider -eq 'ollama') {
            Write-Host "LUMBSDEN | TestPilot AI v$($health.version) está disponible en http://127.0.0.1:$port"
            $applicationUri = $healthUri.Replace('/api/health', '/')
            Start-Process $applicationUri
            return
        }
    } catch {
        if (-not (Get-Process -Id $process.Id -ErrorAction SilentlyContinue)) { break }
    }
}

if (Get-Process -Id $process.Id -ErrorAction SilentlyContinue) {
    Stop-Process -Id $process.Id
}
Remove-Item -LiteralPath $pidPath -Force -ErrorAction SilentlyContinue
throw 'TestPilot AI no inició correctamente. Ejecuta Diagnose-TestPilot.ps1 para revisar el entorno.'
