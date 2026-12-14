import { BoardEngine, RED, BLACK, colorOf } from './engine.js';
import { LocalBotAdapter } from './adapter.js';
import { LEVELS } from './ai.js';
import { getAuth, signInAnonymously } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js';
import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js';
import {
  equalTo, get, getDatabase, onChildAdded, onDisconnect, onValue, orderByChild, push, query,
  ref, remove, runTransaction, serverTimestamp, set, update,
} from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-database.js';

const NS = 'http://www.w3.org/2000/svg';
const CELL = 40, MX = 30, MY = 30;
// Replace these values with the Firebase web app settings from Firebase Console.
// Enable Realtime Database and configure its URL before deploying to GitHub Pages.
const firebaseConfig = {
  apiKey: "AIzaSyDJCAjRhqwSMLKx5pBDwxqahsJ248epxWw",
  authDomain: "cotuong-cc6be.firebaseapp.com",
  databaseURL: "https://cotuong-cc6be-default-rtdb.asia-southeast1.firebasedatabase.app",
  projectId: "cotuong-cc6be",
  storageBucket: "cotuong-cc6be.firebasestorage.app",
  messagingSenderId: "899019111092",
  appId: "1:899019111092:web:c44cf8596ad8c612ab35e1",
  measurementId: "G-G0WK82VEVD"
};
const firebaseConfigured = !Object.values(firebaseConfig).some((value) => value.includes('YOUR_'));
const firebaseApp = firebaseConfigured ? initializeApp(firebaseConfig) : null;
const auth = firebaseApp ? getAuth(firebaseApp) : null;
const database = firebaseApp ? getDatabase(firebaseApp) : null;
const CHARS = {
  K: ['帥', '將'], A: ['仕', '士'], B: ['相', '象'], R: ['俥', '車'], N: ['傌', '馬'], C: ['炮', '包'], P: ['兵', '卒'],
};
const TIME_LIMIT = 15 * 60;
const QUICK_CHATS = ['Chào bạn, chúc chơi vui!', 'Nước đi hay đấy!', 'Cho tôi suy nghĩ chút nhé', 'Chơi lại ván nữa nhé?', 'Cảm ơn bạn!'];
const EMOJIS = ['😀', '😎', '😅', '😭', '😡', '👍', '👏', '🤝'];
const opposite = (color) => color === RED ? BLACK : RED;
const roomSide = (color) => color === RED ? 'red' : 'black';
const newPlayerId = () => window.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`;
const newRoomCode = () => {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
  return Array.from({ length: 6 }, () => chars[Math.floor(Math.random() * chars.length)]).join('');
};

const $ = (id) => document.getElementById(id);
const px = (c) => MX + c * CELL;
const py = (r) => MY + r * CELL;
function el(name, attrs = {}, parent) {
  const n = document.createElementNS(NS, name);
  for (const k in attrs) n.setAttribute(k, attrs[k]);
  if (parent) parent.appendChild(n);
  return n;
}

// ---------- Sound (Web Audio, synthesized) ----------
const TURN_LIMIT = 30;

class Sound {
  constructor() { this.ctx = null; this.enabled = true; }
  _ctx() {
    if (!this.ctx) { const AC = window.AudioContext || window.webkitAudioContext; if (AC) this.ctx = new AC(); }
    if (this.ctx && this.ctx.state === 'suspended') this.ctx.resume();
    return this.ctx;
  }
  _tone(freq, dur, { type = 'sine', gain = 0.3, when = 0, slide = 0 } = {}) {
    const ctx = this._ctx(); if (!ctx || !this.enabled) return;
    const t = ctx.currentTime + when;
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.type = type; o.frequency.setValueAtTime(freq, t);
    if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(20, freq + slide), t + dur);
    g.gain.setValueAtTime(gain, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    o.connect(g).connect(ctx.destination); o.start(t); o.stop(t + dur + 0.02);
  }
  _noise(dur, gain, when = 0) {
    const ctx = this._ctx(); if (!ctx || !this.enabled) return;
    const len = Math.floor(ctx.sampleRate * dur), buf = ctx.createBuffer(1, len, ctx.sampleRate), d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len);
    const s = ctx.createBufferSource(); s.buffer = buf;
    const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 1800;
    const g = ctx.createGain(); g.gain.value = gain;
    s.connect(f).connect(g).connect(ctx.destination); s.start(ctx.currentTime + when);
  }
  move() { this._tone(220, 0.09, { type: 'triangle', gain: 0.5, slide: -120 }); this._noise(0.04, 0.25); }
  capture() { this.move(); this._tone(140, 0.18, { type: 'square', gain: 0.25, when: 0.05, slide: -60 }); this._noise(0.1, 0.4, 0.04); }
  check() { this._tone(880, 0.15, { type: 'square', gain: 0.18 }); this._tone(1175, 0.25, { type: 'square', gain: 0.18, when: 0.15 }); }
  end(win) { (win ? [523, 659, 784] : [392, 330, 262]).forEach((f, i) => this._tone(f, 0.3, { type: 'triangle', gain: 0.3, when: i * 0.18 })); }
}

// ---------- Game controller ----------
class App {
  constructor() {
    this.engine = new BoardEngine();
    this.adapter = new LocalBotAdapter('medium');
    this.sound = new Sound();
    this.level = 'medium';
    this.playerId = newPlayerId();
    this.playerColor = RED;
    this.match = null;
    this.roomData = null;
    this.roomUnsubscribers = [];
    this.processedMoveId = null;
    this.animatingMove = null;
    this.emojiCount = 0;
    this.musicEnabled = true;
    this.adapter.onOpponentMove((m) => this.onOpponentMove(m));
    this.adapter.onTimerSync(() => {});
    this.svg = $('board');
    this.drawGrid();
    this.dynamic = el('g', {}, this.svg);
    this.svg.addEventListener('pointerdown', (e) => this.onTap(e));
    this.bindUI();
    this.time = { [RED]: TIME_LIMIT, [BLACK]: TIME_LIMIT };
    this.turnTime = TURN_LIMIT;
    this.over = true;
    this.thinking = false;
    this.selected = null; this.moves = []; this.last = null;
    this.render(); this.renderClocks();
  }

  drawGrid() {
    const s = this.svg;
    el('rect', { x: px(0), y: py(0), width: 8 * CELL, height: 9 * CELL, class: 'grid-border' }, s);
    const line = (x1, y1, x2, y2) => el('line', { x1, y1, x2, y2, class: 'grid-line' }, s);
    for (let r = 1; r < 9; r++) line(px(0), py(r), px(8), py(r));
    for (let c = 1; c < 8; c++) { line(px(c), py(0), px(c), py(4)); line(px(c), py(5), px(c), py(9)); }
    for (const r0 of [0, 7]) { line(px(3), py(r0), px(5), py(r0 + 2)); line(px(5), py(r0), px(3), py(r0 + 2)); }
    // cross marks for cannons and pawns
    const mark = (r, c) => {
      const g = 4, l = 9;
      for (const sx of [-1, 1]) for (const sy of [-1, 1]) {
        if ((c === 0 && sx === -1) || (c === 8 && sx === 1)) continue;
        const x = px(c), y = py(r);
        el('polyline', { points: `${x + sx * (g + l)},${y + sy * g} ${x + sx * g},${y + sy * g} ${x + sx * g},${y + sy * (g + l)}`, class: 'grid-line' }, s);
      }
    };
    for (const c of [1, 7]) { mark(2, c); mark(7, c); }
    for (const c of [0, 2, 4, 6, 8]) { mark(3, c); mark(6, c); }
    const t = el('text', { x: px(4), y: (py(4) + py(5)) / 2, class: 'river-text' }, s);
    t.textContent = '楚河    漢界';
    const tt = el('text', { x: px(4), y: (py(4) + py(5)) / 2 + 0.5, class: 'river-text', style: 'font-size:11px;letter-spacing:3px', dy: '1.7em' }, s);
    tt.textContent = 'CỜ TƯỚNG';
  }

  bindUI() {
    const chat = $('chat-panel'), emo = $('emoji-panel');
    QUICK_CHATS.forEach((txt) => {
      const b = document.createElement('button'); b.textContent = txt;
      b.onclick = () => { chat.hidden = true; this.sendChat(txt); };
      chat.appendChild(b);
    });
    EMOJIS.forEach((em) => {
      const b = document.createElement('button'); b.textContent = em;
      b.onclick = () => { emo.hidden = true; this.emojiCount++; $('emoji-count').textContent = this.emojiCount; this.sendChat(em); };
      emo.appendChild(b);
    });
    $('btn-chat').onclick = () => { emo.hidden = true; chat.hidden = !chat.hidden; };
    $('btn-emoji').onclick = () => { chat.hidden = true; emo.hidden = !emo.hidden; };
    $('btn-back-lobby').onclick = () => this.returnToLobby();
    $('btn-menu').onclick = () => { $('menu-modal').hidden = false; };
    $('m-lobby').onclick = () => this.returnToLobby();
    $('m-close').onclick = () => { $('menu-modal').hidden = true; };
    $('m-new').onclick = () => {
      $('menu-modal').hidden = true;
      if (this.match) this.returnToLobby();
      else this.newGame();
    };
    $('m-resign').onclick = () => { $('menu-modal').hidden = true; if (!this.over) this.endGame('lose', 'Bạn đã xin thua.'); };
    $('m-sound').onclick = () => { this.sound.enabled = !this.sound.enabled; $('m-sound').textContent = `Âm thanh: ${this.sound.enabled ? 'Bật' : 'Tắt'}`; };
    $('r-new').onclick = () => {
      $('result-modal').hidden = true;
      if (this.match) this.returnToLobby();
      else this.newGame();
    };
    const lv = $('levels');
    Object.entries(LEVELS).forEach(([key, cfg]) => {
      const b = document.createElement('button'); b.textContent = cfg.label; b.dataset.level = key;
      b.onclick = () => { this.level = key; this.adapter.setLevel(key); this.refreshLevels(); };
      lv.appendChild(b);
    });
    this.refreshLevels();
    $('mode-boss').onclick = () => this.startBossGame();
    $('mode-pvp').onclick = () => this.openRoomDialog();
    $('lobby-quest').onclick = () => this.openLobbyDialog('Nhiệm vụ hằng ngày', 'Thắng 1 ván cờ để hoàn thành nhiệm vụ. Tính năng nhiệm vụ sẽ được cập nhật khi có tài khoản người chơi.');
    $('tool-settings').onclick = () => this.openSettingsDialog();
    $('tool-ranking').onclick = () => this.openLobbyDialog('Bảng xếp hạng', 'Bảng xếp hạng trực tuyến chưa được kết nối. Hãy quay lại sau nhé!');
    $('tool-help').onclick = () => this.openLobbyDialog('Bạn bè & Luật chơi', 'Luật cờ tướng: chiếu hết tướng đối phương để thắng. Tướng không được ra ngoài cung; hai tướng không được nhìn thẳng mặt nhau. Tính năng bạn bè trực tuyến chưa được kết nối.');
    $('tool-share').onclick = () => this.shareGame();
    $('lobby-modal-close').onclick = () => {
      if (this.match && !this.match.started) this.leaveOnlineMatch();
      $('lobby-modal').hidden = true;
    };
  }

  startBossGame() {
    this.playerColor = RED;
    this.svg.classList.remove('board-flipped');
    $('lobby-screen').hidden = true;
    $('game-screen').hidden = false;
    this.newGame();
  }

  returnToLobby() {
    clearInterval(this.timer);
    this.leaveOnlineMatch();
    this.adapter.resign();
    this.over = true; this.thinking = false; this.selected = null; this.moves = [];
    $('menu-modal').hidden = true;
    $('result-modal').hidden = true;
    $('chat-panel').hidden = true; $('emoji-panel').hidden = true;
    $('game-screen').hidden = true;
    $('lobby-screen').hidden = false;
  }

  openLobbyDialog(title, message) {
    $('lobby-modal-title').textContent = title;
    const content = $('lobby-modal-content');
    content.replaceChildren();
    const p = document.createElement('p'); p.textContent = message;
    content.appendChild(p);
    $('lobby-modal-actions').replaceChildren();
    $('lobby-modal').hidden = false;
  }

  openSettingsDialog() {
    $('lobby-modal-title').textContent = 'Cài đặt';
    const content = $('lobby-modal-content'); content.replaceChildren();
    const note = document.createElement('p'); note.textContent = 'Tùy chỉnh âm thanh trong ván đấu.';
    content.appendChild(note);
    const actions = $('lobby-modal-actions'); actions.replaceChildren();
    const addToggle = (label, getValue, setValue) => {
      const button = document.createElement('button'); button.className = 'btn';
      const refresh = () => { button.textContent = `${label}: ${getValue() ? 'Bật' : 'Tắt'}`; };
      button.onclick = () => { setValue(!getValue()); refresh(); };
      refresh(); actions.appendChild(button);
    };
    addToggle('Âm thanh', () => this.sound.enabled, (value) => { this.sound.enabled = value; });
    addToggle('Nhạc nền', () => this.musicEnabled, (value) => { this.musicEnabled = value; });
    $('lobby-modal').hidden = false;
  }

  openRoomDialog() {
    $('lobby-modal-title').textContent = 'Đấu Đối Kháng';
    const content = $('lobby-modal-content'); content.replaceChildren();
    const intro = document.createElement('p'); intro.textContent = 'Tạo phòng, nhập mã phòng hoặc tìm đối thủ ngẫu nhiên.';
    const input = document.createElement('input');
    input.className = 'room-code-input'; input.type = 'text'; input.maxLength = 6;
    input.placeholder = 'Nhập mã phòng'; input.setAttribute('aria-label', 'Mã phòng');
    const notice = document.createElement('p'); notice.className = 'lobby-notice'; notice.setAttribute('aria-live', 'polite');
    content.append(intro, input, notice);
    const actions = $('lobby-modal-actions'); actions.replaceChildren();
    const addButton = (label, callback) => {
      const button = document.createElement('button'); button.type = 'button'; button.className = 'btn';
      button.textContent = label; button.onclick = () => callback(notice); actions.appendChild(button);
    };
    addButton('Tạo phòng mới', (status) => this.createRoom(false, status));
    addButton('Vào phòng', (status) => this.joinRoom(input.value, status));
    addButton('Tìm trận ngẫu nhiên', (status) => this.findRandomRoom(status));
    $('lobby-modal').hidden = false;
    input.focus();
  }

  async authenticate() {
    if (!auth) throw new Error('Hãy điền cấu hình Firebase ở đầu file js/app.js để bật đấu trực tuyến.');
    if (!auth.currentUser) await signInAnonymously(auth);
    this.playerId = auth.currentUser.uid;
  }

  roomRef(roomId) { return ref(database, `rooms/${roomId}`); }

  async createRoom(isPublic, status) {
    if (!database) {
      status.textContent = 'Hãy điền cấu hình Firebase ở đầu file js/app.js để bật đấu trực tuyến.';
      return;
    }
    status.textContent = 'Đang tạo phòng...';
    try {
      await this.authenticate();
      let roomId, committed = false;
      for (let attempt = 0; attempt < 5 && !committed; attempt++) {
        roomId = newRoomCode();
        const result = await runTransaction(this.roomRef(roomId), (current) => current === null ? {
          roomId,
          status: 'waiting',
          isPublic,
          players: { red: { id: this.playerId, name: 'Kỳ Thủ 1', online: true }, black: null },
          turn: 'red',
          lastMove: null,
          chat: null,
          createdAt: serverTimestamp(),
        } : undefined);
        committed = result.committed;
      }
      if (!committed) throw new Error('Không thể tạo mã phòng, vui lòng thử lại.');
      this.match = { roomId, color: RED, isOwner: true, isPublic, started: false };
      await this.prepareDisconnect(roomId, RED, true);
      this.listenToRoom(roomId, status);
      this.showWaitingRoom(roomId, status, isPublic);
    } catch (error) {
      status.textContent = error.message || 'Không thể tạo phòng. Hãy kiểm tra cấu hình và quyền Firebase.';
    }
  }

  async joinRoom(rawCode, status) {
    if (!database) {
      status.textContent = 'Hãy điền cấu hình Firebase ở đầu file js/app.js để bật đấu trực tuyến.';
      return;
    }
    const roomId = rawCode.toUpperCase().trim();
    if (!roomId) { status.textContent = 'Vui lòng nhập mã phòng.'; return; }
    status.textContent = 'Đang kiểm tra phòng...';
    try {
      await this.authenticate();
      const joined = await this.claimBlackSeat(roomId);
      if (!joined) { status.textContent = 'Phòng không tồn tại hoặc đã đầy!'; return; }
      this.match = { roomId, color: BLACK, isOwner: false, isPublic: false, started: false };
      await this.prepareDisconnect(roomId, BLACK);
      this.listenToRoom(roomId, status);
    } catch (error) {
      status.textContent = error.message || 'Không thể vào phòng. Hãy kiểm tra kết nối Firebase.';
    }
  }

  async claimBlackSeat(roomId) {
    const result = await runTransaction(this.roomRef(roomId), (room) => {
      if (!room || room.status !== 'waiting' || room.players?.black) return;
      room.players = room.players || {};
      room.players.black = { id: this.playerId, name: 'Kỳ Thủ 2', online: true };
      room.status = 'playing';
      return room;
    });
    return result.committed;
  }

  async findRandomRoom(status) {
    if (!database) {
      status.textContent = 'Hãy điền cấu hình Firebase ở đầu file js/app.js để bật đấu trực tuyến.';
      return;
    }
    status.textContent = 'Đang tìm đối thủ...';
    try {
      await this.authenticate();
      const snapshot = await get(query(ref(database, 'rooms'), orderByChild('status'), equalTo('waiting')));
      const waiting = snapshot.val();
      for (const [roomId, room] of Object.entries(waiting || {})) {
        if (room?.isPublic && room.players?.black == null && await this.claimBlackSeat(roomId)) {
          this.match = { roomId, color: BLACK, isOwner: false, isPublic: true, started: false };
          await this.prepareDisconnect(roomId, BLACK);
          this.listenToRoom(roomId, status);
          return;
        }
      }
      await this.createRoom(true, status);
    } catch (error) {
      status.textContent = error.message || 'Không thể tìm trận. Hãy kiểm tra kết nối Firebase.';
    }
  }

  showWaitingRoom(roomId, status, isPublic) {
    const content = $('lobby-modal-content');
    content.replaceChildren();
    const message = document.createElement('p');
    message.textContent = isPublic ? 'Đang tìm đối thủ...' : 'Đang chờ đối thủ vào phòng.';
    const code = document.createElement('strong');
    code.className = 'room-code';
    code.textContent = roomId;
    const notice = document.createElement('p');
    notice.className = 'lobby-notice';
    notice.setAttribute('aria-live', 'polite');
    notice.textContent = isPublic ? '' : 'Gửi mã phòng này cho bạn bè để bắt đầu.';
    content.append(message, code, notice);
    if (status) status.textContent = '';
    const actions = $('lobby-modal-actions');
    actions.replaceChildren();
    const copy = document.createElement('button');
    copy.type = 'button'; copy.className = 'btn'; copy.textContent = 'Copy mã phòng';
    copy.onclick = async () => {
      try { await navigator.clipboard.writeText(roomId); notice.textContent = 'Đã sao chép mã phòng.'; }
      catch { notice.textContent = `Mã phòng: ${roomId}`; }
    };
    const cancel = document.createElement('button');
    cancel.type = 'button'; cancel.className = 'btn btn-ghost'; cancel.textContent = 'Hủy phòng';
    cancel.onclick = async () => {
      try { await remove(this.roomRef(roomId)); }
      finally { this.resetOnlineMatch(); $('lobby-modal').hidden = true; }
    };
    actions.append(copy, cancel);
  }

  async prepareDisconnect(roomId, color, waitingOwner = false) {
    const room = this.roomRef(roomId);
    if (waitingOwner) await onDisconnect(room).remove();
    await onDisconnect(ref(database, `rooms/${roomId}/players/${roomSide(color)}/online`)).set(false);
  }

  listenToRoom(roomId, statusElement) {
    const room = this.roomRef(roomId);
    const unsubscribe = onValue(room, (snapshot) => {
      const data = snapshot.val();
      if (!data) {
        if (this.match?.roomId === roomId && !this.match.started) {
          if (statusElement) statusElement.textContent = 'Phòng đã bị hủy.';
          this.resetOnlineMatch();
        }
        return;
      }
      this.roomData = data;
      if (data.status === 'playing' && this.match?.color === RED) {
        onDisconnect(room).cancel().then(() =>
          onDisconnect(ref(database, `rooms/${roomId}/players/red/online`)).set(false)).catch(() => {});
      }
      this.updatePlayerLabels(data);
      if (data.status === 'playing' && !this.match.started) this.startOnlineGame(data);
      if (data.status === 'playing') this.handleOpponentDisconnect(data);
      if (data.status === 'finished' && !this.over) {
        const won = data.winner === roomSide(this.match.color);
        this.endGame(won ? 'win' : data.winner ? 'lose' : 'draw',
          won ? 'Đối thủ đã thoát trận — Bạn thắng!' : data.winner ? 'Bạn đã thua ván đấu.' : 'Ván đấu kết thúc hòa.');
      }
    }, (error) => {
      if (statusElement) statusElement.textContent = error.message || 'Không thể theo dõi phòng đấu.';
    });
    this.roomUnsubscribers.push(unsubscribe);
    const chatUnsubscribe = onChildAdded(ref(database, `rooms/${roomId}/chat`), (snapshot) => {
      const message = snapshot.val();
      if (message?.playerId && message.playerId !== this.playerId && typeof message.text === 'string') {
        this.bubble('bubble-opp', message.text);
      }
    });
    this.roomUnsubscribers.push(chatUnsubscribe);
  }

  handleOpponentDisconnect(room) {
    const opponent = room.players?.[roomSide(opposite(this.match.color))];
    if (opponent && opponent.online === false && room.status === 'playing') {
      update(this.roomRef(this.match.roomId), { status: 'finished', winner: roomSide(this.match.color) }).catch(() => {});
    }
  }

  updatePlayerLabels(room) {
    const black = room.players?.black;
    $('me-name').textContent = room.players?.[roomSide(this.match.color)]?.name || 'Bạn';
    $('opp-name').textContent = room.players?.[roomSide(opposite(this.match.color))]?.name || (black ? 'Đối thủ' : 'Đang chờ');
  }

  startOnlineGame(room) {
    this.match.started = true;
    this.playerColor = this.match.color;
    this.adapter.resign();
    this.engine.reset();
    this.engine.turn = room.turn === 'black' ? BLACK : RED;
    this.over = false; this.thinking = false; this.selected = null; this.moves = []; this.last = null;
    this.processedMoveId = room.lastMove?.moveId || null;
    this.time = { [RED]: TIME_LIMIT, [BLACK]: TIME_LIMIT };
    this.turnTime = TURN_LIMIT;
    this.svg.classList.toggle('board-flipped', this.playerColor === BLACK);
    $('lobby-screen').hidden = true;
    $('game-screen').hidden = false;
    $('lobby-modal').hidden = true;
    $('check-banner').hidden = true;
    clearInterval(this.timer);
    this.timer = setInterval(() => this.tick(), 1000);
    this.updatePlayerLabels(room);
    this.render(); this.renderClocks();
    this.listenToMoves();
  }

  listenToMoves() {
    const unsubscribe = onValue(ref(database, `rooms/${this.match.roomId}/lastMove`), (snapshot) => {
      const move = snapshot.val();
      if (!move?.moveId || move.moveId === this.processedMoveId || move.playerId === this.playerId || this.over) return;
      this.processedMoveId = move.moveId;
      const rec = this.engine.makeMove(move.from, move.to);
      if (rec) {
        this.animatingMove = rec;
        this.afterMove(rec);
        setTimeout(() => { this.animatingMove = null; this.render(); }, 260);
      }
    });
    this.roomUnsubscribers.push(unsubscribe);
  }

  async sendChat(text) {
    this.bubble('bubble-me', text);
    if (!this.match || !database) return;
    try {
      await set(push(ref(database, `rooms/${this.match.roomId}/chat`)), {
        playerId: this.playerId,
        name: this.roomData?.players?.[roomSide(this.match.color)]?.name || 'Kỳ Thủ',
        text,
        timestamp: serverTimestamp(),
      });
    } catch {}
  }

  async sendOnlineMove(from, to) {
    const { roomId, color } = this.match;
    const moveId = newPlayerId();
    this.thinking = true;
    try {
      const result = await runTransaction(this.roomRef(roomId), (room) => {
        const side = color === RED ? 'red' : 'black';
        if (!room || room.status !== 'playing' || room.turn !== side || room.players?.[side]?.id !== this.playerId) return;
        room.turn = side === 'red' ? 'black' : 'red';
        room.lastMove = {
          moveId, playerId: this.playerId, from, to,
          piece: this.engine.at(from[0], from[1]),
          timestamp: serverTimestamp(),
        };
        return room;
      });
      if (!result.committed) { this.thinking = false; return; }
      const rec = this.engine.makeMove(from, to);
      this.thinking = false;
      if (rec) {
        this.selected = null; this.moves = [];
        this.afterMove(rec);
      }
    } catch (error) {
      this.thinking = false;
      this.bubble('bubble-me', 'Không thể đồng bộ nước đi. Vui lòng thử lại.');
    }
  }

  async leaveOnlineMatch() {
    if (!this.match || !database) return;
    const { roomId, color, isOwner } = this.match;
    try {
      if (this.match.started && this.roomData?.status === 'playing') {
        await update(this.roomRef(roomId), { status: 'finished', winner: color === RED ? 'black' : 'red' });
      } else if (isOwner) {
        await remove(this.roomRef(roomId));
      } else {
        await set(ref(database, `rooms/${roomId}/players/${roomSide(color)}/online`), false);
      }
    } catch {}
    this.resetOnlineMatch();
  }

  resetOnlineMatch() {
    this.roomUnsubscribers.forEach((unsubscribe) => unsubscribe());
    this.roomUnsubscribers = [];
    this.match = null; this.roomData = null; this.playerColor = RED;
    this.svg.classList.remove('board-flipped');
  }

  async shareGame() {
    const shareData = { title: 'Cờ Tướng', text: 'Cùng chơi Cờ Tướng nhé!', url: window.location.href };
    try {
      if (navigator.share) await navigator.share(shareData);
      else if (navigator.clipboard) {
        await navigator.clipboard.writeText(shareData.url);
        this.openLobbyDialog('Chia sẻ', 'Đã sao chép đường dẫn trò chơi.');
      } else this.openLobbyDialog('Chia sẻ', shareData.url);
    } catch (error) {
      if (error.name !== 'AbortError') this.openLobbyDialog('Chia sẻ', 'Không thể chia sẻ đường dẫn trên thiết bị này.');
    }
  }

  refreshLevels() {
    document.querySelectorAll('#levels button').forEach((b) => b.classList.toggle('on', b.dataset.level === this.level));
  }

  bubble(id, text) {
    const b = $(id); b.textContent = text; b.hidden = false;
    clearTimeout(b._t); b._t = setTimeout(() => { b.hidden = true; }, 2200);
  }

  newGame() {
    this.engine.reset();
    this.adapter.start({ level: this.level });
    this.selected = null; this.moves = []; this.last = null; this.over = false; this.thinking = false;
    this.time = { [RED]: TIME_LIMIT, [BLACK]: TIME_LIMIT };
    this.turnTime = TURN_LIMIT;
    $('check-banner').hidden = true;
    clearInterval(this.timer);
    this.timer = setInterval(() => this.tick(), 1000);
    this.render(); this.renderClocks();
  }

  tick() {
    if (this.over) return;
    const t = this.engine.turn;
    this.time[t]--;
    this.turnTime = Math.max(0, this.turnTime - 1);
    this.renderClocks();
    this.adapter.syncTimer({ red: this.time[RED], black: this.time[BLACK] });
    if (this.time[t] <= 0) {
      this.endGame(t === this.playerColor ? 'lose' : 'win', t === this.playerColor ? 'Bạn đã hết giờ.' : 'Đối thủ đã hết giờ.');
    } else if (this.turnTime <= 0) {
      this.endGame(t === this.playerColor ? 'lose' : 'win', t === this.playerColor ? 'Bạn đã hết lượt.' : 'Đối thủ đã hết lượt.');
    }
  }

  renderClocks() {
    const fmt = (s) => `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(Math.max(0, s) % 60).padStart(2, '0')}`;
    for (const [c, id] of [[RED, 'clock-r'], [BLACK, 'clock-b']]) {
      const e = $(id); e.querySelector('.clock-total').textContent = fmt(this.time[c]);
      e.classList.toggle('active', !this.over && this.engine.turn === c);
      e.classList.toggle('low', this.time[c] <= 30);
      const on = !this.over && this.engine.turn === c;
      e.classList.toggle('turn-warning', on && this.turnTime <= 4);
      const av = $(c === RED ? 'avatar-r' : 'avatar-b');
      av.classList.toggle('active', on);
      const turnCount = e.querySelector('.turn-count');
      turnCount.hidden = !on || this.turnTime > 4;
      turnCount.textContent = String(this.turnTime);
      const ring = $(c === RED ? 'ring-r' : 'ring-b');
      ring.classList.toggle('on', on);
      if (on) {
        const left = Math.max(0, Math.min(1, this.turnTime / TURN_LIMIT));
        av.style.setProperty('--turn-elapsed', `${360 * (1 - left)}deg`);
        const bar = ring.querySelector('.ring-bar');
        bar.style.strokeDashoffset = (-169.65 * (1 - left)).toFixed(2);
        ring.dataset.state = left > 0.5 ? 'ok' : left > 4 / TURN_LIMIT ? 'warn' : 'danger';
      } else {
        av.style.removeProperty('--turn-elapsed');
      }
    }
  }

  onTap(ev) {
    if (this.over || this.thinking || this.engine.turn !== this.playerColor) return;
    $('chat-panel').hidden = true; $('emoji-panel').hidden = true;
    const pt = this.svg.createSVGPoint(); pt.x = ev.clientX; pt.y = ev.clientY;
    const p = pt.matrixTransform(this.svg.getScreenCTM().inverse());
    const c = Math.round((p.x - MX) / CELL), r = Math.round((p.y - MY) / CELL);
    if (!BoardEngine.inside(r, c)) return;
    this.tapCell(r, c);
  }

  tapCell(r, c) {
    const piece = this.engine.at(r, c);
    if (this.selected && this.moves.some(([mr, mc]) => mr === r && mc === c)) {
      this.playMove(this.selected, [r, c]);
      return;
    }
    if (piece && colorOf(piece) === this.playerColor) {
      this.selected = [r, c]; this.moves = this.engine.legalMoves(r, c);
    } else { this.selected = null; this.moves = []; }
    this.render();
  }

  playMove(from, to) {
    if (this.match) {
      this.sendOnlineMove(from, to);
      return;
    }
    const rec = this.engine.makeMove(from, to);
    if (!rec) return;
    this.selected = null; this.moves = [];
    this.afterMove(rec);
    if (!this.over && this.engine.turn !== this.playerColor) {
      this.thinking = true;
      this.adapter.sendMove({ from, to }, this.engine.clone());
    }
  }

  onOpponentMove(m) {
    this.thinking = false;
    if (this.over) return;
    const rec = this.engine.makeMove(m.from, m.to);
    if (rec) this.afterMove(rec);
  }

  afterMove(rec) {
    this.last = rec;
    this.turnTime = TURN_LIMIT;
    const st = this.engine.getStatus();
    $('check-banner').hidden = st.state !== 'check';
    if (st.state === 'check') { this.sound.check(); setTimeout(() => { $('check-banner').hidden = true; }, 1400); }
    else if (rec.captured) this.sound.capture(); else this.sound.move();
    this.render(); this.renderClocks();
    if (st.winner) {
      const won = st.winner === this.playerColor;
      this.endGame(won ? 'win' : 'lose', st.state === 'checkmate' ? (won ? 'Chiếu hết! Bạn thắng.' : 'Bạn bị chiếu hết.') : (won ? 'Đối thủ hết nước đi.' : 'Bạn hết nước đi.'));
    } else if (this.engine.isInsufficientMaterial()) {
      this.endGame('draw', 'Hết quân tấn công — hòa cờ.');
    }
  }

  endGame(result, text) {
    this.over = true; this.thinking = false;
    this.adapter.resign();
    if (this.match && this.roomData?.status === 'playing') {
      const winner = result === 'draw' ? null : roomSide(result === 'win' ? this.match.color : opposite(this.match.color));
      update(this.roomRef(this.match.roomId), { status: 'finished', winner }).catch(() => {});
    }
    clearInterval(this.timer);
    this.sound.end(result === 'win');
    $('result-title').textContent = { win: '🏆 THẮNG', lose: 'THUA', draw: 'HÒA' }[result];
    $('result-text').textContent = text;
    this.renderClocks();
    setTimeout(() => { $('result-modal').hidden = false; }, 500);
  }

  render() {
    const g = this.dynamic; g.replaceChildren();
    const e = this.engine;
    if (this.last) {
      el('circle', { cx: px(this.last.from[1]), cy: py(this.last.from[0]), r: 5, class: 'last-from' }, g);
    }
    if (e.isInCheck(e.turn)) {
      const k = e.findKing(e.turn);
      if (k) el('circle', { cx: px(k[1]), cy: py(k[0]), r: 19, class: 'king-check' }, g);
    }
    for (let r = 0; r < 10; r++) for (let c = 0; c < 9; c++) {
      const p = e.at(r, c); if (!p) continue;
      if (this.animatingMove && this.animatingMove.to[0] === r && this.animatingMove.to[1] === c) continue;
      const red = colorOf(p) === RED;
      const grp = el('g', { class: 'piece' + (this.selected && this.selected[0] === r && this.selected[1] === c ? ' selected' : '') }, g);
      const x = px(c), y = py(r);
      el('ellipse', { cx: x + 2, cy: y + 9, rx: 21, ry: 17, class: 'piece-shadow' }, grp);
      el('circle', { cx: x, cy: y + 6, r: 18.5, class: 'piece-side' }, grp);
      el('circle', { cx: x, cy: y, r: 18.5, class: 'piece-body' }, grp);
      el('circle', { cx: x, cy: y, r: 17.6, class: 'piece-rim' }, grp);
      el('circle', { cx: x, cy: y, r: 16, class: 'piece-ring' }, grp);
      el('circle', { cx: x, cy: y, r: 13.8, class: 'piece-ring inner' }, grp);
      el('ellipse', { cx: x - 3, cy: y - 8, rx: 11, ry: 6.5, class: 'piece-gloss' }, grp);
      const t = el('text', { x, y: y + 1, class: 'piece-text ' + (red ? 'red' : 'black') }, grp);
      t.textContent = CHARS[p.toUpperCase()][red ? 0 : 1];
      if (this.last && this.last.to[0] === r && this.last.to[1] === c) el('circle', { cx: x, cy: y, r: 20.5, class: 'last-glow' }, g);
    }
    if (this.animatingMove) {
      const { from, to, piece } = this.animatingMove;
      const red = colorOf(piece) === RED;
      const x = px(from[1]), y = py(from[0]);
      const moving = el('g', { class: 'piece remote-move', transform: `translate(${x} ${y})` }, g);
      el('circle', { cx: 0, cy: 6, r: 18.5, class: 'piece-side' }, moving);
      el('circle', { cx: 0, cy: 0, r: 18.5, class: 'piece-body' }, moving);
      el('circle', { cx: 0, cy: 0, r: 16, class: 'piece-ring' }, moving);
      const label = el('text', { x: 0, y: 1, class: 'piece-text ' + (red ? 'red' : 'black') }, moving);
      label.textContent = CHARS[piece.toUpperCase()][red ? 0 : 1];
      const animation = el('animateTransform', {
        attributeName: 'transform', type: 'translate', from: '0 0',
        to: `${px(to[1]) - x} ${py(to[0]) - y}`, dur: '240ms', fill: 'freeze',
      }, moving);
      animation.beginElement();
    }
    for (const [r, c] of this.moves) {
      if (e.at(r, c)) el('circle', { cx: px(c), cy: py(r), r: 21, class: 'hint-capture' }, g);
      else el('circle', { cx: px(c), cy: py(r), r: 6, class: 'hint-dot' }, g);
    }
  }
}

window.addEventListener('DOMContentLoaded', () => { window.app = new App(); });
document.addEventListener('gesturestart', (e) => e.preventDefault());
document.addEventListener('dblclick', (e) => e.preventDefault());
