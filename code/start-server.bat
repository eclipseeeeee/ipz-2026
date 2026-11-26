cd /d "%~dp0"
start /b cmd /c "timeout /t 2 >nul & start http://localhost:8010"
python -m http.server 8010
