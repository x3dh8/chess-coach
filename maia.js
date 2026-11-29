// Maia-3 (5M model): a neural network trained on millions of human games. Given a position and a rating,
// it says how likely a person at that rating is to play each move, so bots can play like real people.
// Loads on demand (about 37 MB the first time, then cached for offline use). If it can't load or run on this
// device, the callers fall back to Stockfish.
const BASE = new URL('./engine/maia/', import.meta.url).href;
const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
const LOAD_TIMEOUT = 90000, MOVE_TIMEOUT = 6000, RETRY_AFTER = 5 * 60000;
let maia = null, loading = null, failedAt = 0;

const timeout = (p, ms) => new Promise((res, rej) => { const t = setTimeout(() => rej(new Error('timeout')), ms); p.then(v => { clearTimeout(t); res(v) }, e => { clearTimeout(t); rej(e) }) });

// Start loading Maia (safe to call often). Resolves true when it is ready, false if it couldn't load.
export function maiaLoad() {
  if (maia) return Promise.resolve(true);
  if (loading) return loading;
  if (failedAt && Date.now() - failedAt < RETRY_AFTER) return Promise.resolve(false);
  const work = (async () => {
    const [{ Maia3 }, bytes] = await Promise.all([
      import(BASE + 'maia3.js'),
      fetch(BASE + 'maia3_5m.onnx').then(r => { if (!r.ok) throw new Error('model HTTP ' + r.status); return r.arrayBuffer() }),
    ]);
    const m = new Maia3({ variant: '5m', modelBytes: bytes, numThreads: 1, wasmPaths: { wasm: BASE + 'ort-wasm-simd-threaded.wasm' }, topK: 0 });
    await m.load();
    await m.predict({ fen: START, selfElo: 1500 }); // warm-up, and proof that it really runs here
    return m;
  })();
  work.then(m => { maia = m; failedAt = 0 }, () => { }); // a slow load that finishes after the timeout still counts
  loading = timeout(work, LOAD_TIMEOUT).then(() => true, e => { console.warn('Maia unavailable, bots use Stockfish:', e); failedAt = Date.now(); return false }).finally(() => { loading = null });
  return loading;
}
export const maiaStatus = () => maia ? 'ready' : loading ? 'loading' : failedAt ? 'failed' : 'idle';

// How people at `elo` play in this position (against someone rated `oppElo`).
// history: up to 7 earlier positions (FENs, oldest first). wait: how long to wait for Maia if it's still loading.
// Returns { moves: [[uci, probability], ...] best first, win: chance for the side to move (draws count half) }, or null.
export async function maiaPredict(fen, { elo, oppElo, history = [], wait = 3000 } = {}) {
  if (!maia) { const ok = await timeout(maiaLoad(), wait).catch(() => false); if (!ok || !maia) return null }
  const run = priorFens => timeout(maia.predict({ fen, selfElo: elo, oppoElo: oppElo || elo, priorFens, topK: 0 }), MOVE_TIMEOUT);
  try {
    let r;
    try { r = await run(history.length ? history.slice(-7) : undefined) } catch (e) { if (!history.length || e.message === 'timeout') throw e; r = await run() } // bad history? try without it
    return { moves: [...r.moves.entries()], win: r.winProbability };
  } catch (e) { console.warn('Maia move failed, using Stockfish:', e); return null }
}
