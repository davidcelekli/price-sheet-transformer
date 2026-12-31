#!/bin/sh
# Builds the two web pages, each one file with the engine inside. Needs the wasm32-unknown-unknown target.
set -eu
cd "$(dirname "$0")"
cargo build --release --lib --target wasm32-unknown-unknown
python3 - <<'PY'
import base64, pathlib
wasm = pathlib.Path("target/wasm32-unknown-unknown/release/price_sheet.wasm").read_bytes()
read = lambda name: pathlib.Path(name).read_text()
wasm = base64.b64encode(wasm).decode()
for source, target in [("page/index.html", "index.html"), ("page/simple.html", "simple.html")]:
    page = read(source).replace("__SCENE__", read("page/scene.js")).replace("__FILM__", read("page/film.js")).replace("__DEAL__", read("page/deal.js")).replace("__APP__", read("page/app.js"))
    page = page.replace("__WASM__", wasm).replace("__SHEET__", read("sheet.csv").strip())
    pathlib.Path(target).write_text(page)
    print(f"{target}: {len(page) // 1024} KB")
PY
