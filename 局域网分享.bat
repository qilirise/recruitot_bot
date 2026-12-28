@echo off
chcp 936 >nul
setlocal
title 27秋招日报 - 局域网分享
cd /d "%~dp0" || exit /b 1
call scripts\python-env.bat || exit /b 1

echo 同一局域网内的用户可通过本机 IPv4 地址访问页面和公开数据。
echo 仅在可信网络下启动，关闭本窗口可停止分享。
for /f "tokens=2 delims=:" %%a in ('ipconfig ^| findstr /c:"IPv4"') do (
    for %%b in (%%a) do echo http://%%b:8000/
)
"%QIUZHAO_PY%" server.py 8000 --open
pause
