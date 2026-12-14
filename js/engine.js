// BoardEngine: pure Xiangqi state + rules (no DOM).
// Board 10 rows x 9 cols. Row 0 = top (Black side), row 9 = bottom (Red side).
// Uppercase = Red, lowercase = Black. K=General A=Advisor B=Elephant R=Rook N=Horse C=Cannon P=Pawn

export const RED = 'r';
export const BLACK = 'b';
export const ROWS = 10;
export const COLS = 9;

export const INITIAL_LAYOUT = [
  'rnbakabnr',
  '.........',
  '.c.....c.',
  'p.p.p.p.p',
  '.........',
  '.........',
  'P.P.P.P.P',
  '.C.....C.',
  '.........',
  'RNBAKABNR',
];

export function colorOf(piece) {
  if (!piece) return null;
  return piece === piece.toUpperCase() ? RED : BLACK;
}
export const opposite = (c) => (c === RED ? BLACK : RED);

export class BoardEngine {
  constructor() { this.reset(); }

  reset() {
    this.board = INITIAL_LAYOUT.map((row) => row.split('').map((ch) => (ch === '.' ? null : ch)));
    this.turn = RED;
    this.history = [];
  }

  clone() {
    const e = new BoardEngine();
    e.board = this.board.map((r) => r.slice());
    e.turn = this.turn;
    e.history = this.history.slice();
    return e;
  }

  at(r, c) { return this.board[r][c]; }
  static inside(r, c) { return r >= 0 && r < ROWS && c >= 0 && c < COLS; }

  _inPalace(color, r, c) {
    if (c < 3 || c > 5) return false;
    return color === RED ? r >= 7 && r <= 9 : r >= 0 && r <= 2;
  }

  // Pseudo-legal destinations (ignores check / flying general).
  _pseudoMoves(r, c) {
    const piece = this.board[r][c];
    if (!piece) return [];
    const color = colorOf(piece);
    const type = piece.toUpperCase();
    const out = [];
    const tryAdd = (nr, nc) => {
      if (!BoardEngine.inside(nr, nc)) return false;
      const t = this.board[nr][nc];
      if (t && colorOf(t) === color) return false;
      out.push([nr, nc]);
      return true;
    };
    switch (type) {
      case 'K':
        for (const [dr, dc] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const nr = r + dr, nc = c + dc;
          if (this._inPalace(color, nr, nc)) tryAdd(nr, nc);
        }
        break;
      case 'A':
        for (const [dr, dc] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) {
          const nr = r + dr, nc = c + dc;
          if (this._inPalace(color, nr, nc)) tryAdd(nr, nc);
        }
        break;
      case 'B':
        for (const [dr, dc] of [[2, 2], [2, -2], [-2, 2], [-2, -2]]) {
          const nr = r + dr, nc = c + dc;
          if (!BoardEngine.inside(nr, nc)) continue;
          if (color === RED ? nr < 5 : nr > 4) continue; // cannot cross river
          if (this.board[r + dr / 2][c + dc / 2]) continue; // blocked eye
          tryAdd(nr, nc);
        }
        break;
      case 'R':
        for (const [dr, dc] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          let nr = r + dr, nc = c + dc;
          while (BoardEngine.inside(nr, nc)) {
            if (this.board[nr][nc]) { tryAdd(nr, nc); break; }
            out.push([nr, nc]);
            nr += dr; nc += dc;
          }
        }
        break;
      case 'N':
        for (const [lr, lc, dr, dc] of [
          [-1, 0, -2, -1], [-1, 0, -2, 1], [1, 0, 2, -1], [1, 0, 2, 1],
          [0, -1, -1, -2], [0, -1, 1, -2], [0, 1, -1, 2], [0, 1, 1, 2],
        ]) {
          const nr = r + dr, nc = c + dc;
          if (!BoardEngine.inside(nr, nc)) continue;
          if (this.board[r + lr][c + lc]) continue; // hobbled leg
          tryAdd(nr, nc);
        }
        break;
      case 'C':
        for (const [dr, dc] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          let nr = r + dr, nc = c + dc;
          while (BoardEngine.inside(nr, nc) && !this.board[nr][nc]) {
            out.push([nr, nc]);
            nr += dr; nc += dc;
          }
          // jump over exactly one screen
          nr += dr; nc += dc;
          while (BoardEngine.inside(nr, nc)) {
            const t = this.board[nr][nc];
            if (t) { if (colorOf(t) !== color) out.push([nr, nc]); break; }
            nr += dr; nc += dc;
          }
        }
        break;
      case 'P': {
        const fwd = color === RED ? -1 : 1;
        tryAdd(r + fwd, c);
        const crossed = color === RED ? r <= 4 : r >= 5;
        if (crossed) { tryAdd(r, c - 1); tryAdd(r, c + 1); }
        break;
      }
      default:
    }
    return out;
  }

  findKing(color) {
    const k = color === RED ? 'K' : 'k';
    for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) if (this.board[r][c] === k) return [r, c];
    return null;
  }

  generalsFacing() {
    const rk = this.findKing(RED), bk = this.findKing(BLACK);
    if (!rk || !bk || rk[1] !== bk[1]) return false;
    for (let r = bk[0] + 1; r < rk[0]; r++) if (this.board[r][rk[1]]) return false;
    return true;
  }

  isInCheck(color) {
    const king = this.findKing(color);
    if (!king) return true;
    if (this.generalsFacing()) return true;
    for (let r = 0; r < ROWS; r++) {
      for (let c = 0; c < COLS; c++) {
        const p = this.board[r][c];
        if (p && colorOf(p) !== color) {
          if (this._pseudoMoves(r, c).some(([mr, mc]) => mr === king[0] && mc === king[1])) return true;
        }
      }
    }
    return false;
  }

  // Fully legal moves for the piece at (r,c): no self-check, no flying general.
  legalMoves(r, c) {
    const piece = this.board[r][c];
    if (!piece) return [];
    const color = colorOf(piece);
    return this._pseudoMoves(r, c).filter(([nr, nc]) => {
      const captured = this.board[nr][nc];
      this.board[nr][nc] = piece;
      this.board[r][c] = null;
      const bad = this.isInCheck(color);
      this.board[r][c] = piece;
      this.board[nr][nc] = captured;
      return !bad;
    });
  }

  allLegalMoves(color = this.turn) {
    const moves = [];
    for (let r = 0; r < ROWS; r++) {
      for (let c = 0; c < COLS; c++) {
        const p = this.board[r][c];
        if (p && colorOf(p) === color) {
          for (const [tr, tc] of this.legalMoves(r, c)) moves.push({ from: [r, c], to: [tr, tc] });
        }
      }
    }
    return moves;
  }

  hasLegalMove(color = this.turn) {
    for (let r = 0; r < ROWS; r++) {
      for (let c = 0; c < COLS; c++) {
        const p = this.board[r][c];
        if (p && colorOf(p) === color && this.legalMoves(r, c).length) return true;
      }
    }
    return false;
  }

  isLegalMove(from, to) {
    const p = this.board[from[0]][from[1]];
    if (!p || colorOf(p) !== this.turn) return false;
    return this.legalMoves(from[0], from[1]).some(([r, c]) => r === to[0] && c === to[1]);
  }

  // Applies a move; returns move record or null if illegal.
  makeMove(from, to) {
    if (!this.isLegalMove(from, to)) return null;
    return this.applyUnchecked(from, to);
  }

  applyUnchecked(from, to) {
    const piece = this.board[from[0]][from[1]];
    const captured = this.board[to[0]][to[1]];
    this.board[to[0]][to[1]] = piece;
    this.board[from[0]][from[1]] = null;
    const mover = this.turn;
    this.turn = opposite(this.turn);
    const rec = { from, to, piece, captured, color: mover };
    this.history.push(rec);
    return rec;
  }

  undo() {
    const m = this.history.pop();
    if (!m) return null;
    this.board[m.from[0]][m.from[1]] = m.piece;
    this.board[m.to[0]][m.to[1]] = m.captured;
    this.turn = m.color;
    return m;
  }

  // Status for side to move: 'playing' | 'check' | 'checkmate' | 'stalemate'
  // (In Xiangqi, having no legal move loses in both cases; winner = opposite(turn).)
  getStatus() {
    const inCheck = this.isInCheck(this.turn);
    const hasMove = this.allLegalMoves(this.turn).length > 0;
    if (!hasMove) return { state: inCheck ? 'checkmate' : 'stalemate', winner: opposite(this.turn) };
    return { state: inCheck ? 'check' : 'playing', winner: null };
  }

  // Draw by insufficient material (no attacking pieces left for either side).
  isInsufficientMaterial() {
    for (const row of this.board) {
      for (const p of row) if (p && 'RNCP'.includes(p.toUpperCase())) return false;
    }
    return true;
  }

  perft(depth) {
    if (depth === 0) return 1;
    let n = 0;
    for (const m of this.allLegalMoves()) {
      this.applyUnchecked(m.from, m.to);
      n += this.perft(depth - 1);
      this.undo();
    }
    return n;
  }
}
