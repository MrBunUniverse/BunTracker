#!/bin/bash
# Removes regenerable build caches while preserving server/desktop/build/libs/slimevr.jar.
set -euo pipefail
cd "$(dirname "$0")/.."

before=$(du -sh . | awk '{print $1}')
echo "Before: $before"

cargo clean --manifest-path gui/tauri/Cargo.toml

rm -rf \
	build \
	server/core/build \
	.gradle \
	.kotlin \
	gui/app/dist \
	gui/app/node_modules/.vite

if [ -d server/desktop/build ]; then
	find server/desktop/build -mindepth 1 \
		! -path 'server/desktop/build/libs' \
		! -path 'server/desktop/build/libs/slimevr.jar' \
		-delete
fi

after=$(du -sh . | awk '{print $1}')
echo "After:  $after"
