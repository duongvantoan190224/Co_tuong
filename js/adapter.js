import { XiangqiAI } from './ai.js?v=17';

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
  }

  setLevel(level) { this.ai.setLevel(level); }

  start({ level } = {}) {
    this.token++;
    if (level) this.ai.setLevel(level);
  }

  async sendMove(_move, engine) {
    const token = ++this.token;
    const move = await this.ai.think(engine);
    if (token !== this.token || !move) return;
    this._emitMove(move);
  }

  resign() { this.token++; }
  dispose() { this.token++; super.dispose(); }
}
