@echo off
chcp 65001 > nul
title اختيار صفحات النشر في الجروبات
cd /d "%~dp0"
node choose_pages.js
pause
