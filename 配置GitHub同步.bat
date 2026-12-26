@echo off
chcp 936 >nul
setlocal
title 27秋招日报 - 配置 GitHub 同步
cd /d "%~dp0" || exit /b 1
set "PATH=%PATH%;%ProgramFiles%\Git\cmd"
if not exist .git goto failed
git remote get-url origin >nul 2>&1
if errorlevel 1 (
    git remote add origin https://github.com/qilirise/recruitot_bot.git || goto failed
)

echo 如需认证，请按 Git 凭据管理器的提示登录。
if /i "%~1"=="--push" (
    echo 正在将本地 main 分支推送到 origin...
    git push -u origin main || goto failed
    echo 推送成功。
) else (
    echo 正在试运行推送，不修改远程仓库...
    git push --dry-run origin main || goto failed
    echo 检查完成，可使用「推送GitHub.bat」推送本地 main 分支。
)
pause
exit /b 0

:failed
echo [失败] 请检查 Git 安装、仓库地址、分支状态和登录权限。
pause
exit /b 1
