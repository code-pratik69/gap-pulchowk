#!/usr/bin/env bash
# Starts a free AI model on GitHub's own machine. Called by src/facebook.js only when there is a new post.
set -euo pipefail
cd "$(mktemp -d)"
curl -fsSL --retry 3 -o ollama.tar.zst https://github.com/ollama/ollama/releases/download/v0.40.25/ollama-linux-amd64.tar.zst
echo "48dae470e2cf4a5d42d36dcf8a9364facef4bd277bf2a7a5e7518a9991d4ef99  ollama.tar.zst" | sha256sum -c -
mkdir ollama && tar --zstd -xf ollama.tar.zst -C ollama --exclude='*cuda*' --exclude='*vulkan*' --exclude='*mlx*'
rm ollama.tar.zst
nohup ./ollama/bin/ollama serve > serve.log 2>&1 &
for _ in $(seq 60); do curl -fs http://127.0.0.1:11434/api/version && break; sleep 1; done
./ollama/bin/ollama pull "$1" 2>&1 | tail -1
