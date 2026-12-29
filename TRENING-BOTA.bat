@echo off
rem Trening bota 1v1 na tym komputerze: bot gra sam ze soba, lepsza wersja zapisuje sie w teamstats\trainer-bot.json.
rem Mozna zamknac okno w kazdej chwili, postep zostaje.
cd /d "%~dp0"
node --import tsx scripts/trainer/train.ts %*
pause
