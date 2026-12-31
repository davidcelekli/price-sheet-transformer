#!/bin/sh
# Builds the web page: one file, with the engine inside. Needs the wasm32-unknown-unknown target.
set -eu
cd "$(dirname "$0")"
cargo build --release --lib --target wasm32-unknown-unknown
python3 - <<'PY'
import base64, pathlib
wasm = pathlib.Path("target/wasm32-unknown-unknown/release/price_sheet.wasm").read_bytes()
page = pathlib.Path("page/index.html").read_text()
page = page.replace("__WASM__", base64.b64encode(wasm).decode()).replace("__SHEET__", pathlib.Path("sheet.csv").read_text().strip())
out = pathlib.Path("demo.html")
out.write_text(page)
print(f"{out}: {out.stat().st_size // 1024} KB")
PY
