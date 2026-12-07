#!/bin/bash
# Builds "MaintainX Calculator.app" on THIS computer, pointing at this folder. Run again if the folder moves.
# Usage: bash scripts/build-app.sh [destination folder, default ~/Applications]
set -euo pipefail
REPO="$(cd "$(dirname "$0")/.." && pwd)"
DEST="${1:-$HOME/Applications}"
[ "$(uname)" = "Darwin" ] || { echo "The desktop app is for Mac. Elsewhere, use: npm start"; exit 1; }
NODE="$(command -v node)" || { echo "Node.js is not installed."; exit 1; }
case "$REPO$NODE" in *'"'*|*'\'*) echo "The folder path contains a quote or backslash. Move the folder and try again."; exit 1;; esac
mkdir -p "$DEST"
APP="$DEST/MaintainX Calculator.app"
SRC="$(mktemp -d)/app.applescript"
cat > "$SRC" <<APPLESCRIPT
on run
	set repoFolder to "$REPO"
	set nodePath to "$NODE"
	set isUp to "/usr/bin/curl -s -m 3 http://localhost:3400/ | /usr/bin/grep -q 'MaintainX Calculator'"
	try
		do shell script isUp
	on error
		-- the brackets matter: without them the app waits for the server to exit before opening the page
		do shell script "cd " & quoted form of repoFolder & " && ( IDLE_MINUTES=60 nohup " & quoted form of nodePath & " server.mjs >> \"\$HOME/Library/Logs/maintainx-calculator.log\" 2>&1 < /dev/null & )"
		delay 2
		try
			do shell script isUp
		on error
			display dialog "MaintainX Calculator could not start. Details are in Library/Logs/maintainx-calculator.log, or ask your agent to run it." buttons {"OK"} default button 1
			return
		end try
	end try
	open location "http://localhost:3400"
end run
APPLESCRIPT
/usr/bin/osacompile -o "$APP" "$SRC"
echo "Built: $APP"
echo "It stops itself after 60 minutes without use."
