@echo off
chcp 936 >nul
setlocal
title 27秋招日报 - 设置每日自动更新
cd /d "%~dp0" || exit /b 1
call scripts\python-env.bat || exit /b 1

choice /c YN /m "确认每天 09:00 在本地更新腾讯文档数据和 DeepSeek 用量？"
if not "%errorlevel%"=="1" exit /b 0

echo [1/2] 测试数据抓取...
"%QIUZHAO_PY%" fetch_data.py
if errorlevel 1 (
    echo [失败] 数据抓取测试失败，请检查 Python 安装及网络连接后重试。
    pause
    exit /b 1
)

echo [2/2] 注册计划任务...
schtasks /Create /F /TN "Qiuzhao27DailyUpdate" ^
    /TR "\"%QIUZHAO_PY%\" \"%~dp0fetch_data.py\"" ^
    /SC DAILY /ST 09:00
if errorlevel 1 (
    echo [失败] 计划任务创建失败，请检查权限。
    pause
    exit /b 1
)
echo 设置成功！可运行「取消每日自动更新.bat」取消任务。
pause
