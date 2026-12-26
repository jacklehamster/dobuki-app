#!/bin/sh
cd "$(dirname "$0")" || exit 1
node tools/demo.js || read -r _
