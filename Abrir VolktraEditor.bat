@echo off
chcp 65001 >nul
title Rowaize Editor
cd /d "%~dp0"
rem tudo dentro de ( ) : o cmd lê o bloco inteiro antes de rodar, então a atualização pode trocar este arquivo sem quebrar nada
(
  rem confere RODANDO o node; se não rodar, procura onde o instalador do Node coloca ele
  node -v >nul 2>nul || if exist "%ProgramFiles%\nodejs\node.exe" set "PATH=%ProgramFiles%\nodejs;%PATH%"
  node -v >nul 2>nul || if exist "%LOCALAPPDATA%\Programs\nodejs\node.exe" set "PATH=%LOCALAPPDATA%\Programs\nodejs;%PATH%"
  node -v >nul 2>nul || goto instalar
  rem atualização que ficou pela metade ou biblioteca faltando: conserta mostrando o andamento e já abre o programa (sai com 10)
  node motor\oficina.mjs --se-precisar --janela
  if errorlevel 10 exit /b 0
  rem abre como programa: o servidor roda escondido e fecha junto com a janela (registro em %APPDATA%\VolktraEditor\servidor.log)
  node interface\servidor.mjs --janela
  if errorlevel 1 pause
  exit /b 0
)

:instalar
echo.
echo  Falta o Node.js, o programa que roda o Rowaize Editor.
echo.
choice /c SN /m " Instalar agora"
if errorlevel 2 exit /b 1
call "%~dp0Instalar VolktraEditor.bat"
exit /b 0
