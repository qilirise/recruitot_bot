@echo off
chcp 936 >nul
setlocal
title 27秋招日报 - 数据更新
cd /d "%~dp0" || exit /b 1
call scripts\python-env.bat || exit /b 1

echo [1/3] 从腾讯文档抓取秋招数据...
"%QIUZHAO_PY%" fetch_data.py
if errorlevel 1 (
    echo [失败] 请检查 Python 安装及网络连接后重试。
    pause
    exit /b 1
)

echo [2/3] 更新 OfferShow 数据...
"%QIUZHAO_PY%" fetch_offershow.py
if errorlevel 1 echo [警告] OfferShow 更新失败，保留上次的数据。

echo [3/3] 同步生成文件到 GitHub...
set "PATH=%PATH%;%ProgramFiles%\Git\cmd"
if defined QIUZHAO_OUT_DIR goto local
if not exist .git goto local
git symbolic-ref --quiet HEAD | findstr /x "refs/heads/main" >nul || goto local

set "FILES=data.js data_source2.js deepseek_usage.js offershow_data.js 秋招日报.md"
for %%F in (%FILES%) do if not exist "%%F" goto local
git diff --quiet HEAD -- %FILES%
if errorlevel 2 goto failed
if not errorlevel 1 (
    echo 数据没有变化，跳过提交。
    goto done
)
git commit --only -m "每日数据更新 %date% %time%" -- %FILES% || goto failed
git push origin main || goto failed
echo GitHub 同步成功。
goto done

:failed
echo [警告] GitHub 同步失败。数据已保存在本地，请查看上方 Git 提示。
pause
exit /b 1

:local
echo 仅在 main 分支且数据完整写入当前仓库时自动提交。本次仅更新本地文件。
:done
pause
exit /b 0
