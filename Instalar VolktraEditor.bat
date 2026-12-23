@echo off
chcp 65001 >nul
title Instalar Rowaize Editor
cd /d "%~dp0"
echo.
echo  ==========================================================
echo     Rowaize Editor - instalação
echo  ==========================================================
echo   Pode rodar de novo quando quiser: só instala o que faltar.
echo.

rem ---------------------------------------------------------------- Node.js
rem confere RODANDO o node (o "where" acha restos de instalações antigas que não funcionam)
call :achar_node
if errorlevel 1 goto sem_node
:node_ok
set "NODE_MAIOR=0"
for /f "tokens=1 delims=." %%v in ('node -p "process.versions.node" 2^>nul') do set "NODE_MAIOR=%%v"
if %NODE_MAIOR% LSS 20 (
  echo  O Node.js deste computador é antigo. Instale a versão LTS em https://nodejs.org e rode este instalador de novo.
  goto erro
)

rem ---------------------------------------------------------------- bibliotecas
echo  [1/2] Instalando as bibliotecas (ffmpeg, Whisper, Playwright)...
rem se falhar no meio, as bibliotecas que já existiam voltam para o lugar
node motor\bibliotecas.mjs --instalar
if errorlevel 1 goto erro

rem ---------------------------------------------------------------- conferência (fontes, placa de vídeo, atalho)
echo.
echo  [2/2] Conferindo o computador e criando o atalho...
node motor\instalar.mjs --sem-modelos
if errorlevel 1 goto erro

echo.
echo  Pronto! O resto é pela tela do programa: escolher a IA, entrar na sua conta e
echo  baixar o reconhecimento de fala.
echo.
rem /sem-abrir = chamado por outro instalador (Kit Premium): ele continua depois daqui
if /i "%~1"=="/sem-abrir" exit /b 0
choice /c SN /t 20 /d S /m " Abrir o Rowaize Editor agora"
if errorlevel 2 exit /b 0
start "Rowaize Editor" /min cmd /c ""%~dp0Abrir VolktraEditor.bat""
exit /b 0

:achar_node
node -v >nul 2>nul
if not errorlevel 1 exit /b 0
rem não rodou: procura nas pastas onde o instalador do Node coloca ele (vale também logo depois de instalar, sem reabrir)
for %%d in ("%ProgramFiles%\nodejs" "%LOCALAPPDATA%\Programs\nodejs") do (
  if exist "%%~d\node.exe" (
    set "PATH=%%~d;%PATH%"
    exit /b 0
  )
)
exit /b 1

:sem_node
echo  Falta o Node.js (o programa que roda o Rowaize Editor).
where node >nul 2>nul
if not errorlevel 1 (
  echo  Achei um "node" que não funciona neste computador ^(resto de uma instalação antiga^):
  where node
  echo  Instalar o Node.js de novo resolve.
)
where winget >nul 2>nul
if errorlevel 1 goto sem_winget
choice /c SN /m " Instalar o Node.js LTS agora pelo winget"
if errorlevel 2 goto sem_winget
winget install -e --id OpenJS.NodeJS.LTS --accept-source-agreements --accept-package-agreements
echo.
call :achar_node
if not errorlevel 1 (
  echo  Node.js instalado. Continuando a instalação...
  echo.
  goto node_ok
)
echo  Terminou a instalação do Node.js. FECHE esta janela e rode o "Instalar VolktraEditor.bat" de novo.
echo  Se aparecer este mesmo aviso, reinicie o computador e rode de novo.
pause
exit /b 0

:sem_winget
echo  Baixe e instale a versão LTS em https://nodejs.org e depois rode este instalador de novo.
goto erro

:erro
echo.
echo  A instalação não terminou. Veja a mensagem acima.
pause
exit /b 1
