@echo off
chcp 65001 >nul
cd /d "%~dp0"
set JWT_SECRET=skillmatch-exam-secret-change-me
echo SkillMatch: http://localhost:3000
start "" http://localhost:3000
node server.js
pause
