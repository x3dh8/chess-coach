# Chess Coach — notes for Claude

Personal chess training app (plain HTML + JavaScript modules, no build step), installed on iPhone as a
home-screen app. Hosted on Cloudflare; pushing to `main` deploys right away, so work on a branch and open a pull request.
**Merging:** the owner wants Claude to merge its own pull requests: test the change for bugs first (see Checking your work),
then merge it (squash) and say it's live, with the PR link. Don't merge if a test fails or a check on the PR fails; say what's wrong instead.

## Layout
- `index.html`, `app.js` — app shell, settings and saved data (`localStorage`, see `D` and `save` in `app.js`).
- `board.js`, `pieces.js`, `rules.js` — board, piece art, move rules.
- `engine.js` — Stockfish 18 lite (WASM in `engine/`). Bot strength uses `UCI_LimitStrength` / `UCI_Elo` / `Skill Level`.
- `maia.js` — Maia-3 5M (human-like moves, ONNX in `engine/maia/`, built from the `maia3-js` npm package; see `engine/maia/README.md`).
  Bots use it through `botMove` in `bots.js` and fall back to Stockfish if it can't load. Coaches, hints and Game Review stay on Stockfish.
- `bots.js`, `people.js`, `faces.js`, `voice.js` — the 43 opponents, their faces, bios, chat and voices.
- `analysis.js`, `review.js` — coach move labels and Game Review. `book.js`, `openings.js` — opening book.
- `puzzles.js`, `puzzles-data.js` — 542 themed puzzles with hints and explanations.
- `relay/push-relay.js` — small Worker for `/push` and `/backup` (nightly backup cron, KV `BACKUPS`).

## Rules
- **Offline cache:** `sw.js` lists every app file in `FILES` and caches them under version `V`.
  When you add a file, add it to `FILES`. When you change any app file, bump `V` (for example `chess-v6` → `chess-v7`),
  or phones keep the old version.
- Don't break saved data: new settings need defaults in `DEF` so old saves still load.
- Stockfish is GPLv3; keep its notice. Piece art, sounds and puzzles are original to this project.

## Checking your work
- Run locally: `python3 -m http.server 8000`, then open http://localhost:8000.
- `node --check *.js` catches syntax errors.
- Test on a narrow phone-sized screen; this is used mostly on iPhone.
