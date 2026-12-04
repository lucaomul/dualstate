#!/bin/sh
# Exit codes are part of the controller protocol. All project code runs inside this sandbox.
set -eu
umask 077
export HOME=/work/home
export CI=1
export npm_config_cache=/work/cache
export npm_config_userconfig=/dev/null
mkdir -p /work/source "$HOME" "$npm_config_cache" || exit 25
if [ -d /opt/dualstate-cache ]; then
  cp -R /opt/dualstate-cache/. "$npm_config_cache/" || exit 25
fi
tar --extract --file=- --directory=/work/source --no-same-owner --no-same-permissions || exit 25
cd /work/source
if [ ! -f package.json ] || [ ! -f package-lock.json ]; then
  exit 25
fi
node -e 'const { scripts } = JSON.parse(require("node:fs").readFileSync("package.json", "utf8")); if (["typecheck", "build", "test"].some(key => typeof scripts?.[key] !== "string" || !scripts[key].trim())) process.exit(1)' || exit 25
npm ci --offline --ignore-scripts --no-audit --no-fund 1>&2 || exit 21
npm run --offline --ignore-scripts typecheck 1>&2 || exit 22
npm run --offline --ignore-scripts build 1>&2 || exit 23
if [ "${DUALSTATE_STRUCTURED_TESTS:-0}" = "vitest" ]; then
  cp /opt/dualstate-vitest/runner-config.mjs /work/runner-config.mjs || exit 25
  node /opt/dualstate-vitest/node_modules/vitest/vitest.mjs run --config /work/runner-config.mjs \
    --reporter /opt/dualstate-vitest/reporter.mjs || exit 24
elif [ "${DUALSTATE_STRUCTURED_TESTS:-0}" = "1" ]; then
  node --test --test-reporter /opt/dualstate/test-reporter.mjs || exit 24
else
  npm run --offline --ignore-scripts test 1>&2 || exit 24
fi
