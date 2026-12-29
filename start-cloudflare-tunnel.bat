@echo off
setlocal
where cloudflared >nul 2>&1
if errorlevel 1 (
  echo cloudflared bulunamadi.
  echo Once Cloudflare'in resmi Windows surumunu kurun:
  echo https://developers.cloudflare.com/tunnel/downloads/
  pause
  exit /b 1
)
curl.exe --silent --fail http://127.0.0.1:3000/healthz >nul 2>&1
if errorlevel 1 (
  echo Yerel site acik degil. Ilk terminalde node server.js komutunu calistirin.
  pause
  exit /b 1
)
echo Yerel site hazir: http://127.0.0.1:3000
echo Birazdan olusan trycloudflare.com adresini disaridaki kisilerle paylasabilirsiniz.
echo Herkese acik olacaktir; durdurmak icin Ctrl+C basin.
echo Basvuru formu disariya acik olacaktir. Yalnizca herkese paylasilmasi gereken site adresini paylasin; /admin adresini ve yonetici parolasini paylasmayin.
echo.
cloudflared tunnel --url http://127.0.0.1:3000
pause
