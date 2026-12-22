@echo off
echo http://127.0.0.1:8000/  (korea-stat)
python -m http.server 8000 --bind 127.0.0.1 --directory "%~dp0site"
