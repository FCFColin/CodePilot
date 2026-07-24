$bytes = [System.IO.File]::ReadAllBytes('packages\core\src\config\schema.ts')
$total = $bytes.Length
$head = $bytes[0..63]
$headHex = ($head | ForEach-Object { $_.ToString('X2') }) -join ' '
Write-Output "TOTAL_BYTES=$total"
Write-Output "HEAD64=$headHex"
