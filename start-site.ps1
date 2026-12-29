$ErrorActionPreference = 'Stop'
$node = Get-Command node -ErrorAction SilentlyContinue
if (-not $node) { Write-Host 'Node.js bulunamadi. Node.js 22.16 veya uzerini kur.' -ForegroundColor Red; exit 1 }
$nodeVersion = (& node -p "process.versions.node").Trim()
$parts = $nodeVersion.Split('.') | ForEach-Object { [int]$_ }
if ($parts[0] -lt 22 -or ($parts[0] -eq 22 -and $parts[1] -lt 16)) {
  Write-Host "Node.js $nodeVersion bulundu. En az 22.16 gerekli." -ForegroundColor Red; exit 1
}
$secretDir = Join-Path $env:APPDATA 'ITUMTAL-Girisimcilik-Kulubu'
$secretFile = Join-Path $secretDir 'credentials.json'
New-Item -ItemType Directory -Path $secretDir -Force | Out-Null
if (-not (Test-Path $secretFile)) {
  $adminBytes = New-Object byte[] 36
  $keyBytes = New-Object byte[] 32
  $rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
  $rng.GetBytes($adminBytes); $rng.GetBytes($keyBytes); $rng.Dispose()
  $adminPassword = [Convert]::ToBase64String($adminBytes).Replace('+','-').Replace('/','_').TrimEnd('=')
  $encryptionKey = (($keyBytes | ForEach-Object { $_.ToString('x2') }) -join '')
  $settings = [ordered]@{ adminPassword = $adminPassword; dataEncryptionKey = $encryptionKey }
  $settings | ConvertTo-Json | Set-Content -Path $secretFile -Encoding UTF8
  Write-Host ''
  Write-Host 'Ilk kurulum tamamlandi. Bu yonetici parolasini guvenli bir yere kaydet:' -ForegroundColor Green
  Write-Host $adminPassword -ForegroundColor Yellow
  Write-Host 'Sifreleme anahtari proje klasoru disinda saklandi; dosyayi silme.' -ForegroundColor Yellow
} 
$settings = Get-Content -Raw -Path $secretFile | ConvertFrom-Json
if (-not $settings.adminPassword -or -not $settings.dataEncryptionKey) { Write-Host 'credentials.json gecersiz. Dosyayi silmeden once yedekle.' -ForegroundColor Red; exit 1 }
$env:ADMIN_PASSWORD = [string]$settings.adminPassword
$env:DATA_ENCRYPTION_KEY = [string]$settings.dataEncryptionKey
$env:HOST = '127.0.0.1'
Write-Host ''
Write-Host 'Site: http://127.0.0.1:3000'
Write-Host 'Basvuru paneli: http://127.0.0.1:3000/admin'
Write-Host 'Yonetici parolasi:' -ForegroundColor Cyan
Write-Host $env:ADMIN_PASSWORD -ForegroundColor Yellow
Write-Host 'Durdurmak icin Ctrl+C.'
Write-Host ''
Set-Location $PSScriptRoot
& node (Join-Path $PSScriptRoot 'server.js')
