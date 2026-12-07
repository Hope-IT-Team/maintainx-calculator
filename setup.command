#!/bin/bash
# First-time setup. Checks what is needed, saves your MaintainX key in the Keychain, builds the desktop app.
cd "$(dirname "$0")" || exit 1
export PATH="$PATH:/usr/local/bin:/opt/homebrew/bin"
pause() { echo; read -r -p "Press Enter to close." _; }
echo "1. Node.js"
command -v node >/dev/null || { echo "   Not installed. Get the LTS version from https://nodejs.org, then run this again."; pause; exit 1; }
node -e 'process.exit(Number(process.versions.node.split(".")[0]) >= 18 ? 0 : 1)' || { echo "   Too old. Install the current LTS from https://nodejs.org."; pause; exit 1; }
echo "   ok ($(node --version))"
echo "2. A browser that can make PDFs"
if [ -d "/Applications/Google Chrome.app" ] || [ -d "/Applications/Microsoft Edge.app" ] || [ -d "/Applications/Chromium.app" ]; then echo "   ok"; else echo "   Not found. Install Google Chrome to export PDFs. Everything else works without it."; fi
echo "3. Your MaintainX key (MaintainX: Settings, Integrations, API Keys)"
if node cli.mjs key status >/dev/null 2>&1; then echo "   A key is already saved."; else node cli.mjs key set || { echo "   Not saved. You can run this again later."; }; fi
if node cli.mjs key status >/dev/null 2>&1; then echo "4. Checking the key"; node cli.mjs check; fi
echo "5. Desktop app"
bash scripts/build-app.sh
echo; echo "Done. Open \"MaintainX Calculator\" from your Applications folder, or double-click launch.command."
pause
