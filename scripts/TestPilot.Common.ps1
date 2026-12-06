function Get-TestPilotPort {
    param([Parameter(Mandatory = $true)][string]$ProjectRoot)

    $rawPort = $env:PORT
    if (-not $rawPort) {
        $environmentFile = Join-Path $ProjectRoot '.env'
        if (Test-Path -LiteralPath $environmentFile) {
            foreach ($line in Get-Content -LiteralPath $environmentFile) {
                if ($line -match '^\s*(?:export\s+)?PORT\s*=\s*(.*?)\s*$') {
                    $rawPort = $Matches[1].Trim()
                }
            }
        }
    }

    if ($rawPort) {
        if ($rawPort -match '^(["''])(.*?)\1(?:\s+#.*)?$') {
            $rawPort = $Matches[2]
        } else {
            $rawPort = ($rawPort -split '\s+#', 2)[0].Trim()
        }
        $port = 0
        if (-not [int]::TryParse($rawPort, [ref]$port) -or
            $port -lt 1 -or $port -gt 65535) {
            throw 'PORT debe ser un entero entre 1 y 65535.'
        }
        return $port
    }

    return 3001
}
