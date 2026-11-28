param([string]$ProjectRoot = ".")
$ErrorActionPreference = 'Stop'
$root = (Resolve-Path $ProjectRoot).Path
$target = Join-Path $root 'src\system\soundStickerCore.js'
$snippet = Join-Path $PSScriptRoot 'relayExistingSoundSticker_nueva.txt'
if (!(Test-Path $target)) { throw "No existe el archivo: $target" }
if (!(Test-Path $snippet)) { throw "Falta relayExistingSoundSticker_nueva.txt" }
$utf8 = New-Object System.Text.UTF8Encoding($false)
$source = [System.IO.File]::ReadAllText($target, $utf8)
$replacement = [System.IO.File]::ReadAllText($snippet, $utf8).TrimEnd()
$startMarker = 'async function relayExistingSoundSticker(sock, chat, sticker) {'
$endMarker = 'module.exports = {'
$start = $source.IndexOf($startMarker, [System.StringComparison]::Ordinal)
if ($start -lt 0) { throw 'No encontre la funcion exacta. No se modifico ningun archivo.' }
$end = $source.IndexOf($endMarker, $start + $startMarker.Length, [System.StringComparison]::Ordinal)
if ($end -lt 0) { throw 'No encontre module.exports luego de la funcion. No se modifico ningun archivo.' }
if ($source.IndexOf($startMarker, $start + $startMarker.Length, [System.StringComparison]::Ordinal) -ge 0) {
    throw 'La funcion aparece mas de una vez. No se modifico ningun archivo.'
}
$backup = "$target.backup-$(Get-Date -Format yyyyMMdd-HHmmss)"
Copy-Item -LiteralPath $target -Destination $backup -ErrorAction Stop
$newSource = $source.Substring(0, $start) + $replacement + "`r`n`r`n" + $source.Substring($end)
[System.IO.File]::WriteAllText($target, $newSource, $utf8)
Push-Location $root
try {
    node --check $target
    if ($LASTEXITCODE -ne 0) { throw 'Sintaxis invalida' }
} catch {
    Copy-Item -LiteralPath $backup -Destination $target -Force
    throw 'Parche revertido por error de sintaxis.'
} finally { Pop-Location }
Write-Host 'Parche aplicado con sintaxis valida.' -ForegroundColor Green
Write-Host "Respaldo: $backup"
Write-Host 'Reinicia el bot y prueba un sticker NUEVO desde otra cuenta.'
