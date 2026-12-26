#!/bin/sh
cd "$(dirname "$0")" || exit 1
command -v node >/dev/null || { echo "Install Node.js first: https://nodejs.org"; open https://nodejs.org; read -r _; exit 1; }
node dobuki.js || read -r _
