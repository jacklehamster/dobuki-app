#!/bin/sh
cd "$(dirname "$0")" || exit 1
node tools/check.js
echo; echo "Press Enter to close."; read -r _
