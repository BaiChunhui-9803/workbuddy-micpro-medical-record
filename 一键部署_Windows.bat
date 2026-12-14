@echo off
chcp 65001 >nul
setlocal
echo 正在启动 WorkBuddy 影石 Mic Pro 病历助手一键部署...
echo.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0install.ps1"
echo.
if %ERRORLEVEL% NEQ 0 (
    echo [错误] 部署过程中出现问题，请查看上方提示。
) else (
    echo 部署脚本已执行完毕，可按任意键关闭窗口。
)
pause
