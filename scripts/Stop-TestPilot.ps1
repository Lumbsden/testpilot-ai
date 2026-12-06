$ErrorActionPreference = 'Stop'
$pidPath = Join-Path $env:LOCALAPPDATA 'TestPilotAI\server.pid.json'
if (-not (Test-Path $pidPath)) {
    Write-Host 'No existe una instancia registrada para detener.'
    return
}

$record = Get-Content $pidPath -Raw | ConvertFrom-Json
$expectedRoot = (Resolve-Path $PSScriptRoot).Path |
    Split-Path -Parent
if ([IO.Path]::GetFullPath([string]$record.projectRoot) -ne
    [IO.Path]::GetFullPath($expectedRoot)) {
    throw 'El PID registrado pertenece a otra instalación; no se detuvo ningún proceso.'
}

$process = Get-CimInstance Win32_Process -Filter "ProcessId = $([int]$record.pid)"
if (-not $process -or
    $process.Name -notin @('node.exe', 'node') -or
    $process.CommandLine -notlike "*$expectedRoot*server\index.mjs*") {
    throw 'No se pudo verificar que el proceso pertenezca a esta instalación. No se detuvo ningún proceso.'
}

Stop-Process -Id ([int]$record.pid)
Remove-Item -LiteralPath $pidPath -Force
Write-Host 'Se detuvo el proceso de TestPilot AI registrado para esta instalación.'
