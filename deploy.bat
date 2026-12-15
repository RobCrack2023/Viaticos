@echo off
REM Deploy de Viaticos al VPS (doble clic o desde la consola).
REM Uso:  deploy.bat            -> pide confirmacion, sube commits pendientes y despliega
REM       deploy.bat -Force     -> sin confirmacion
REM Cambia SERVER / HOSTIP si el servidor cambia.
setlocal
set "SERVER=soweb-vps"
set "HOSTIP=45.7.231.250"

cd /d "%~dp0"
powershell -NoProfile -ExecutionPolicy Bypass -Command "& '%~dp0deploy.ps1' -Server '%SERVER%' -SshArgs '-o','HostName=%HOSTIP%' -Push %*"
set "RC=%ERRORLEVEL%"
echo.
if not "%RC%"=="0" echo El deploy termino con errores (codigo %RC%).
pause
exit /b %RC%
