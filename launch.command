#!/bin/bash
# Double-click: starts the calculator and opens it in your browser. Close this window to stop it.
cd "$(dirname "$0")" || exit 1
export PATH="$PATH:/usr/local/bin:/opt/homebrew/bin"
pause() { echo; read -r -p "Press Enter to close." _; }
command -v node >/dev/null || { echo "Node.js is not installed. Get the LTS version from https://nodejs.org, then try again."; pause; exit 1; }
if curl -s -m 2 http://localhost:3400/ | grep -q "MaintainX Calculator"; then echo "Already running."; open "http://localhost:3400"; exit 0; fi
( sleep 1.5; open "http://localhost:3400" ) &
node server.mjs || pause
