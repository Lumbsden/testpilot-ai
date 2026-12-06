$ErrorActionPreference = 'Continue'
$projectRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
. (Join-Path $PSScriptRoot 'TestPilot.Common.ps1')

Write-Host 'TestPilot AI · Diagnóstico local'
Write-Host "Instalación: $projectRoot"
if (Get-Command node -ErrorAction SilentlyContinue) {
    $version = node -p "process.versions.node"
    Write-Host "Node.js: $version"
} else {
    Write-Warning 'Node.js no está disponible en PATH.'
}
if (Get-Command npm -ErrorAction SilentlyContinue) {
    Write-Host "npm: $((npm --version).Trim())"
} else {
    Write-Warning 'npm no está disponible en PATH.'
}
if (Test-Path (Join-Path $projectRoot 'dist\index.html')) {
    Write-Host 'Distribución: compilada'
} else {
    Write-Warning 'Distribución ausente; ejecuta Install-TestPilot.ps1.'
}

try {
    $port = Get-TestPilotPort -ProjectRoot $projectRoot
} catch {
    Write-Warning $_.Exception.Message
    $port = 0
}
if ($port -eq 0) {
    $healthUri = $null
} else {
    $healthUri = "http://127.0.0.1:$port/api/health"
}
try {
    if (-not $healthUri) { throw 'Puerto no válido.' }
    $health = Invoke-RestMethod -Uri $healthUri -TimeoutSec 3
    Write-Host "Backend local: disponible (IA local: $($health.aiConfigured))"
} catch {
    Write-Warning "Backend local: no disponible en 127.0.0.1:$port."
}
try {
    $ollama = Invoke-RestMethod -Uri 'http://127.0.0.1:11434/api/tags' -TimeoutSec 3
    $modelAvailable = @($ollama.models | Where-Object {
        $_.name -eq 'qwen3:4b' -or $_.model -eq 'qwen3:4b'
    }).Count -gt 0
    Write-Host "Ollama local: disponible (qwen3:4b: $modelAvailable)"
} catch {
    Write-Warning 'Ollama local: no disponible; la IA quedará desactivada.'
}
$postmanEntry = $env:POSTMAN_CLI_ENTRY
if (-not $postmanEntry -and (Get-Command npm -ErrorAction SilentlyContinue)) {
    $npmRoot = (npm root -g).Trim()
    $candidate = Join-Path $npmRoot 'postman-cli\bin\postman.js'
    if (Test-Path $candidate) { $postmanEntry = $candidate }
}
if ($postmanEntry -and (Test-Path $postmanEntry)) {
    Write-Host 'Postman CLI: entrada configurada y disponible'
} elseif (Get-Command postman -ErrorAction SilentlyContinue) {
    Write-Host 'Postman CLI: comando disponible'
} else {
    Write-Warning 'Postman CLI: no detectado.'
}
