#!/bin/sh
# Builds ./src: a copy of the game's src/ with the experiment patches applied.
set -e
cd "$(dirname "$0")"
rm -rf src
cp -r ../../src src
patch -s -p1 -d src < sim-sail.patch
patch -s -p1 -d src < ai-experimental.patch
echo "patched copy in $(pwd)/src"
