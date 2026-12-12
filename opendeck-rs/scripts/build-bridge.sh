#!/usr/bin/env bash
# Build crate bridge → target/bridge/{bridge.js,bridge_bg.wasm} để app tiêm vào slide.
set -euo pipefail
cd "$(dirname "$0")/.."
export PATH="$HOME/.cargo/bin:$PATH"
CARGO_PROFILE_RELEASE_STRIP=false cargo build -p bridge --release --target wasm32-unknown-unknown
wasm-bindgen --target web --no-typescript --out-dir target/bridge target/wasm32-unknown-unknown/release/bridge.wasm
ls -l target/bridge
