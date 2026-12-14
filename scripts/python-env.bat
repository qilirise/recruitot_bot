@echo off
rem 在调用方的 setlocal 作用域内选择 Python 3，支持显式指定解释器路径。
if defined QIUZHAO_PY exit /b 0
set "QIUZHAO_PY=python"
if exist "%USERPROFILE%\.cache\codex-runtimes\codex-primary-runtime\dependencies\python\python.exe" set "QIUZHAO_PY=%USERPROFILE%\.cache\codex-runtimes\codex-primary-runtime\dependencies\python\python.exe"
where py.exe >nul 2>&1 && set "QIUZHAO_PY=py"
if exist "%USERPROFILE%\.skillhub\runtime\python.exe" set "QIUZHAO_PY=%USERPROFILE%\.skillhub\runtime\python.exe"
if exist "%~dp0..\.venv\Scripts\python.exe" set "QIUZHAO_PY=%~dp0..\.venv\Scripts\python.exe"
exit /b 0
