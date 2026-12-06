$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path -Parent $PSScriptRoot

function Test-NodeVersion {
    $version = (node -p "process.versions.node").Trim()
    $parts = $version.Split('.')
    return ([int]$parts[0] -gt 22) -or
        (([int]$parts[0] -eq 22) -and ([int]$parts[1] -ge 12))
}

if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
    throw 'Node.js 22.12 o posterior es necesario. Instálalo y vuelve a ejecutar este instalador.'
}
if (-not (Test-NodeVersion)) {
    throw "La versión instalada de Node.js ($((node -p "process.versions.node").Trim())) no cumple el mínimo 22.12."
}
if (-not (Get-Command npm -ErrorAction SilentlyContinue)) {
    throw 'No se encontró npm, requerido para instalar las dependencias del proyecto.'
}

Push-Location $projectRoot
try {
    npm ci
    if ($LASTEXITCODE -ne 0) {
        throw 'Falló npm ci. Revisa la conectividad al registro de npm y vuelve a intentar.'
    }

    npm run build
    if ($LASTEXITCODE -ne 0) {
        throw 'La compilación falló. Revisa el error anterior antes de iniciar TestPilot AI.'
    }
} finally {
    Pop-Location
}

$packageMetadata = Get-Content -LiteralPath (Join-Path $projectRoot 'package.json') -Raw | ConvertFrom-Json
Write-Host "LUMBSDEN | TestPilot AI v$($packageMetadata.version) instalado. Inicia la aplicación con .\scripts\Start-TestPilot.ps1"
