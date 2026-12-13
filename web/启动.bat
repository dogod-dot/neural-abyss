@echo off
chcp 65001 >nul
setlocal
title NEURAL ABYSS - DeepSeek 推理脉冲
set "HERE=%~dp0"
set "DSHNODE=%USERPROFILE%\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\node\bin\node.exe"

if exist "%DSHNODE%" (
  set "NODE=%DSHNODE%"
) else (
  where node >nul 2>nul
  if errorlevel 1 (
    echo [x] 没找到 node。请安装 Node.js，或把 DSH 自带的 node 放到 PATH。
    echo     期望路径: %DSHNODE%
    pause
    exit /b 1
  )
  set "NODE=node"
)

echo.
echo   NEURAL ABYSS  ·  DeepSeek 推理脉冲
echo   ----------------------------------------
echo   桥接服务 : http://127.0.0.1:7788
echo   画面     : http://127.0.0.1:7788/
echo   实况模式 : http://127.0.0.1:7788/?mode=bridge
echo   真实回放 : http://127.0.0.1:7788/?mode=trace
echo.
echo   关闭这个窗口即停止服务。
echo.

start "" "http://127.0.0.1:7788/"
"%NODE%" "%HERE%bridge\server.mjs"
pause
