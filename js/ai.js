import { BoardEngine, RED, BLACK, colorOf, opposite } from './engine.js';

const VALUE = { K: 10000, A: 120, B: 120, R: 600, N: 270, C: 285, P: 30 };
const SEARCH_TIMEOUT = Symbol('search timeout');
const SEARCH_TIME_LIMIT = 3000;

// Piece-square tables from Red's perspective (row 0 = top/enemy side). Black mirrors vertically.
const PST = {
  P: [
    [0, 0, 0, 0, 0, 0, 0, 0, 0],
    [90, 90, 110, 120, 120, 120, 110, 90, 90],
    [90, 90, 110, 120, 120, 120, 110, 90, 90],
    [70, 90, 110, 110, 110, 110, 110, 90, 70],
    [70, 70, 70, 70, 70, 70, 70, 70, 70],
    [0, 0, 0, 0, 0, 0, 0, 0, 0],
    [0, 0, 0, 0, 0, 0, 0, 0, 0],
    [0, 0, 0, 0, 0, 0, 0, 0, 0],
    [0, 0, 0, 0, 0, 0, 0, 0, 0],
    [0, 0, 0, 0, 0, 0, 0, 0, 0],
  ].map((r) => r.map((v) => v / 4)),
  N: [
    [4, 8, 16, 12, 4, 12, 16, 8, 4],
    [4, 10, 28, 16, 8, 16, 28, 10, 4],
    [12, 14, 16, 20, 18, 20, 16, 14, 12],
    [8, 24, 18, 24, 20, 24, 18, 24, 8],
    [6, 16, 14, 18, 16, 18, 14, 16, 6],
    [4, 12, 16, 14, 12, 14, 16, 12, 4],
    [2, 6, 8, 6, 10, 6, 8, 6, 2],
    [4, 2, 8, 8, 4, 8, 8, 2, 4],
    [0, 2, 4, 4, -2, 4, 4, 2, 0],
    [0, -4, 0, 0, 0, 0, 0, -4, 0],
  ],
  R: [
    [14, 14, 12, 18, 16, 18, 12, 14, 14],
    [16, 20, 18, 24, 26, 24, 18, 20, 16],
    [12, 12, 12, 18, 18, 18, 12, 12, 12],
    [12, 18, 16, 22, 22, 22, 16, 18, 12],
    [12, 14, 12, 18, 18, 18, 12, 14, 12],
    [12, 16, 14, 20, 20, 20, 14, 16, 12],
    [6, 10, 8, 14, 14, 14, 8, 10, 6],
    [4, 8, 6, 14, 12, 14, 6, 8, 4],
    [8, 4, 8, 16, 8, 16, 8, 4, 8],
    [-2, 10, 6, 14, 12, 14, 6, 10, -2],
  ],
  C: [
    [6, 4, 0, -10, -12, -10, 0, 4, 6],
    [2, 2, 0, -4, -14, -4, 0, 2, 2],
    [2, 2, 0, -10, -8, -10, 0, 2, 2],
    [0, 0, -2, 4, 10, 4, -2, 0, 0],
    [0, 0, 0, 2, 8, 2, 0, 0, 0],
    [-2, 0, 4, 2, 6, 2, 4, 0, -2],
    [0, 0, 0, 2, 4, 2, 0, 0, 0],
    [4, 0, 8, 6, 10, 6, 8, 0, 4],
    [0, 2, 4, 6, 6, 6, 4, 2, 0],
    [0, 0, 2, 6, 6, 6, 2, 0, 0],
  ],
};
const zero = () => Array.from({ length: 10 }, () => Array(9).fill(0));
PST.K = zero(); PST.A = zero(); PST.B = zero();
PST.K[9][4] = 2; PST.K[8][4] = -4;
PST.A[8][4] = 4; PST.B[7][2] = 3; PST.B[7][6] = 3; PST.B[9][2] = 1; PST.B[9][6] = 1;

export const LEVELS = {
  easy: { depth: 1, randomness: 60, minDelay: 500, maxDelay: 1100, label: 'Dễ' },
  medium: { depth: 2, randomness: 12, minDelay: 700, maxDelay: 1500, label: 'Trung bình' },
  hard: { depth: 3, randomness: 0, minDelay: 900, maxDelay: 1800, label: 'Khó' },
};

export class XiangqiAI {
  constructor(level = 'medium') { this.setLevel(level); }

  setLevel(level) { this.level = LEVELS[level] ? level : 'medium'; this.config = LEVELS[this.level]; }

  static evaluate(engine, color) {
    let score = 0;
    for (let r = 0; r < 10; r++) {
      for (let c = 0; c < 9; c++) {
        const p = engine.board[r][c];
        if (!p) continue;
        const t = p.toUpperCase();
        const pc = colorOf(p);
        const v = VALUE[t] + (pc === RED ? PST[t][r][c] : PST[t][9 - r][c]);
        score += pc === color ? v : -v;
      }
    }
    return score;
  }

  _order(engine, moves) {
    return moves
      .map((m) => {
        const cap = engine.board[m.to[0]][m.to[1]];
        const me = engine.board[m.from[0]][m.from[1]];
        m.s = cap ? 10 * VALUE[cap.toUpperCase()] - VALUE[me.toUpperCase()] : 0;
        return m;
      })
      .sort((a, b) => b.s - a.s);
  }

  _search(engine, depth, alpha, beta, color, ply, deadline) {
    if (Date.now() >= deadline) throw SEARCH_TIMEOUT;
    if (depth === 0) {
      if (!engine.hasLegalMove()) return engine.turn === color ? -100000 + ply : 100000 - ply;
      return XiangqiAI.evaluate(engine, color);
    }
    const moves = engine.allLegalMoves(engine.turn);
    if (moves.length === 0) return engine.turn === color ? -100000 + ply : 100000 - ply;
    const maximizing = engine.turn === color;
    let best = maximizing ? -Infinity : Infinity;
    for (const m of this._order(engine, moves)) {
      engine.applyUnchecked(m.from, m.to);
      const v = this._search(engine, depth - 1, alpha, beta, color, ply + 1, deadline);
      engine.undo();
      if (maximizing) { if (v > best) best = v; if (best > alpha) alpha = best; }
      else { if (v < best) best = v; if (best < beta) beta = best; }
      if (alpha >= beta) break;
    }
    return best;
  }

  // Synchronous best-move search. Returns {from,to} or null.
  chooseMove(engine) {
    const work = engine.clone();
    const color = work.turn;
    const deadline = Date.now() + SEARCH_TIME_LIMIT;
    const moves = this._order(work, work.allLegalMoves(color));
    if (!moves.length) return null;
    let bestMove = moves[0];
    for (let depth = 1; depth <= this.config.depth; depth++) {
      let candidate = null, bestScore = -Infinity;
      try {
        for (const m of moves) {
          work.applyUnchecked(m.from, m.to);
          const v = this._search(work, depth - 1, -Infinity, Infinity, color, 1, deadline)
            + Math.random() * this.config.randomness;
          work.undo();
          if (v > bestScore) { bestScore = v; candidate = m; }
        }
      } catch (error) {
        if (error !== SEARCH_TIMEOUT) throw error;
        break;
      }
      bestMove = candidate;
    }
    return { from: bestMove.from, to: bestMove.to };
  }

  // Async with natural-feeling delay.
  think(engine) {
    const { minDelay, maxDelay } = this.config;
    const delay = minDelay + Math.random() * (maxDelay - minDelay);
    const started = Date.now();
    return new Promise((resolve) => {
      setTimeout(() => {
        const move = this.chooseMove(engine);
        const rest = Math.max(0, delay - (Date.now() - started));
        setTimeout(() => resolve(move), rest);
      }, 30);
    });
  }
}

export { opposite, BLACK };
