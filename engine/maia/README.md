# Maia-3 (human-like bot moves)

Files here are vendored, so the app still has no build step:

| File | What it is | From |
|---|---|---|
| `maia3.js` | `maia3-js` web build bundled with `onnxruntime-web/wasm` and `chess.js` (one ES module) | npm `maia3-js@0.2.0`, `onnxruntime-web@1.31.1`, `chess.js@1.4.0` |
| `ort-wasm-simd-threaded.wasm` | ONNX Runtime Web's WebAssembly backend | `onnxruntime-web@1.31.1` |
| `maia3_5m.onnx` | Maia-3 5M model weights (sha256 `f7bd01b3e41dceb5e93eb9f4c61e9c4db8b35411effd1d8c984b006cd74bb804`) | `maia3-js@0.2.0/models/` |

`maia.js` in the app root loads these on demand. The page isn't cross-origin isolated, so ONNX Runtime runs
single-threaded (`numThreads: 1`), which is plenty for one position per bot move.

## Rebuilding

```
mkdir /tmp/maia-build && cd /tmp/maia-build && npm init -y
npm install maia3-js@0.2.0 onnxruntime-web@1.31.1 esbuild
echo "export { Maia3 } from 'maia3-js/web';" > entry.js
npx esbuild entry.js --bundle --format=esm --platform=browser --target=es2020 --minify --legal-comments=eof \
  --alias:onnxruntime-web=onnxruntime-web/wasm --outfile=maia3.js
cp maia3.js node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.wasm node_modules/maia3-js/models/maia3_5m.onnx <repo>/engine/maia/
```

Then bump `V` in `sw.js`.

## Licenses

- Maia-3 / Chessformer model: CSSLab, University of Toronto — https://github.com/CSSLab/maia3 (the repository is AGPL-3.0; the model card points there for the weights' license).
- maia3-js: MIT — https://www.npmjs.com/package/maia3-js
- ONNX Runtime Web: MIT, Microsoft — https://github.com/microsoft/onnxruntime
- chess.js: BSD-2-Clause, Jeff Hlywa — https://github.com/jhlywa/chess.js

The license texts for maia3-js, ONNX Runtime Web and chess.js are kept at the end of `maia3.js`.
