cd /d "%~dp0..\server"
if not exist node_modules call npm install
start /b cmd /c "timeout /t 2 >nul & start http://localhost:3000"
node src/index.js
