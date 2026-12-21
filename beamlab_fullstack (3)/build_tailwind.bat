@echo off
echo Compiling local Tailwind CSS -> static\tailwind.min.css ...
npx tailwindcss -i static/tailwind-input.css -o static/tailwind.min.css --minify --content "./templates/**/*.html,./static/**/*.js"
echo Done! Replace the Tailwind CDN script tag in templates/index.html with:
echo   ^<link rel="stylesheet" href="/static/tailwind.min.css?v=1" /^>
pause
