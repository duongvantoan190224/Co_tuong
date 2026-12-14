import { XiangqiAI } from './ai.js';

// Abstract bridge between UI and the opponent source.
// A FirebaseMatchAdapter can later extend this without touching UI/Engine.
export class MatchAdapter {
  constructor() { this._moveHandlers = []; this._timerHandlers = []; }

  /** Start/reset a match. options: { level } */
  start(/* options */) { throw new Error('not implemented'); }
  /** Send the local player's move; receives the engine state AFTER the move. */
  sendMove(/* move, engine */) { throw new Error('not implemented'); }
  /** Register callback invoked with {from,to} when opponent moves. */
  onOpponentMove(cb) { this._moveHandlers.push(cb); }
  /** Push local clock info to the remote side (no-op locally). */
  syncTimer(/* { red, black } */) {}
  /** Register callback for remote timer updates. */
  onTimerSync(cb) { this._timerHandlers.push(cb); }
  resign() {}
  dispose() { this._moveHandlers = []; this._timerHandlers = []; }

  _emitMove(move) { this._moveHandlers.forEach((cb) => cb(move)); }
  _emitTimer(t) { this._timerHandlers.forEach((cb) => cb(t)); }
}

export class LocalBotAdapter extends MatchAdapter {
  constructor(level = 'medium') {
    super();
    this.ai = new XiangqiAI(level);
    this.token = 0;
    this.worker = null;
    this.timer = null;
  }

  setLevel(level) { this.ai.setLevel(level); }

  start({ level } = {}) {
    this.cancel();
    if (level) this.ai.setLevel(level);
  }

  sendMove(_move, engine) {
    this.cancel();
    const token = ++this.token;
    const { minDelay, maxDelay } = this.ai.config;
    const delay = minDelay + Math.random() * (maxDelay - minDelay);
    const started = Date.now();
    const finish = (move) => {
      if (token !== this.token) return;
      if (this.worker) this.worker.terminate();
      this.worker = null;
      this.timer = setTimeout(() => {
        this.timer = null;
        if (token === this.token && move) this._emitMove(move);
      }, Math.max(0, delay - (Date.now() - started)));
    };
    const fallback = () => {
      const moves = engine.allLegalMoves();
      finish(moves[Math.floor(Math.random() * moves.length)] || null);
    };
    try {
      this.worker = new Worker(new URL('./ai-worker.js', import.meta.url), { type: 'module' });
      this.worker.onmessage = (event) => finish(event.data);
      this.worker.onerror = (event) => { event.preventDefault(); fallback(); };
      this.worker.postMessage({ board: engine.board, turn: engine.turn, level: this.ai.level });
    } catch (error) {
      fallback();
    }
  }

  cancel() {
    this.token++;
    if (this.worker) this.worker.terminate();
    this.worker = null;
    clearTimeout(this.timer);
    this.timer = null;
  }

  resign() { this.cancel(); }
  dispose() { this.cancel(); super.dispose(); }
}
