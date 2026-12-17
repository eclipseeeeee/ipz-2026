@echo off
cd /d "%~dp0"
del /q main.aux main.toc main.out main.log main.pdf 2>nul
for %%i in (1 2 3) do xelatex -interaction=nonstopmode -halt-on-error main.tex || exit /b 1
