import { BoardEngine, RED, BLACK, ROWS, COLS, colorOf } from './engine.js';
import { LocalBotAdapter } from './adapter.js';
import { LEVELS } from './ai.js';
import { getAuth, signInAnonymously } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js';
import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js';
import {
  child, get, getDatabase, onChildAdded, onDisconnect, onValue, push, ref, runTransaction, serverTimestamp, set, update,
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
// ---------- Cấu trúc Realtime Database cho Đấu Đối Kháng (PvP) ----------
// pvp_lobbies/{lobbyId}: { name, createdBy, createdAt, rooms: { {roomId}: {...} } }
// pvp_lobbies/{lobbyId}/rooms/{roomId}: {
//   name, createdBy, createdAt,
//   status: 'waiting' | 'playing' | 'finished',
//   waiting: { id, name, at } | null,                        // nguoi dang bam "Tim doi thu"
//   players: { red: {id,name,online}, black: {id,name,online} } | null,
//   turn, lastMove, chat, winner, startedAt,
// }
// Node goc tren Realtime Database. Neu Rules cua ban chua mo 'pvp_lobbies', hay cap nhat Rules
// (xem README.md) hoac doi PVP_ROOT sang mot node khac duoc phep doc/ghi.
const PVP_ROOT = 'pvp_lobbies';
const DEFAULT_LOBBIES = [
  ['mien-bac', 'Miền Bắc'],
  ['mien-trung', 'Miền Trung'],
  ['mien-nam', 'Miền Nam'],
];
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
    this.flipped = false;
    this.match = null;
    this.roomData = null;
    this.roomUnsubscribers = [];
    this.pvpUnsubscribers = [];
    this.pvp = { lobbyId: null, lobbyName: '', roomId: null, roomName: '' };
    this.pvpView = null;
    this.pvpUI = null;
    this.pvpWaiting = false;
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

  // Nguoi choi cam quan den (phong online) thi lat ban co de quan minh nam duoi.
  // Chi lat toa do khi ve, KHONG xoay ca SVG, nhe vay chu tren quan co va chu song
  // luon doc duoc (khong bi lat nguoc) va bong do / highlight van dung chieu sang.
  setFlipped(flipped) {
    this.flipped = !!flipped;
    this.svg.classList.toggle('board-flipped', this.flipped);
  }

  viewX(c) { return px(this.flipped ? COLS - 1 - c : c); }
  viewY(r) { return py(this.flipped ? ROWS - 1 - r : r); }

  bindUI() {
    const chat = $('chat-panel'), emo = $('emoji-panel'), quick = $('chat-quick');
    QUICK_CHATS.forEach((txt) => {
      const b = document.createElement('button'); b.textContent = txt;
      b.onclick = () => { chat.hidden = true; this.sendChat(txt); };
      quick.appendChild(b);
    });
    EMOJIS.forEach((em) => {
      const b = document.createElement('button'); b.textContent = em;
      b.onclick = () => { emo.hidden = true; this.emojiCount++; $('emoji-count').textContent = this.emojiCount; this.sendChat(em); };
      emo.appendChild(b);
    });
    const chatInput = $('chat-input');
    const submitChat = () => {
      const text = chatInput.value.trim();
      if (!text) return;
      chatInput.value = '';
      this.sendChat(text);
    };
    $('chat-send').onclick = submitChat;
    chatInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); submitChat(); } });
    $('btn-chat').onclick = () => {
      emo.hidden = true;
      chat.hidden = !chat.hidden;
      if (!chat.hidden) { this.scrollChatLog('chat-log'); chatInput.focus(); }
    };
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
    $('lobby-modal-close').onclick = () => this.closePvpDialog();
  }

  startBossGame() {
    this.playerColor = RED;
    this.setFlipped(false);
    $('lobby-screen').hidden = true;
    $('game-screen').hidden = false;
    this.newGame();
  }

  returnToLobby() {
    clearInterval(this.timer);
    this.leaveOnlineMatch();
    this.clearPvpListeners();
    this.pvpView = null;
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

  // ===== Bước 1: danh sách Khu vực (Sảnh) =====
  async openRoomDialog() {
    $('lobby-modal').hidden = false;
    await this.showLobbyList();
  }

  closePvpDialog() {
    if (this.match && !this.match.started) this.leaveOnlineMatch();
    this.clearPvpListeners();
    this.pvpView = null;
    $('lobby-modal').hidden = true;
  }

  clearPvpListeners() {
    this.pvpUnsubscribers.forEach((unsubscribe) => unsubscribe());
    this.pvpUnsubscribers = [];
  }

  async ensureOnline(noticeEl) {
    if (!database || !auth) {
      noticeEl.textContent = 'Hãy điền cấu hình Firebase ở đầu file js/app.js để bật đấu trực tuyến.';
      return false;
    }
    try { await this.authenticate(); return true; }
    catch (error) { noticeEl.textContent = error.message || 'Không thể kết nối Firebase.'; return false; }
  }

  async showLobbyList() {
    this.clearPvpListeners();
    this.pvpView = 'lobbies';
    this.pvp = { lobbyId: null, lobbyName: '', roomId: null, roomName: '' };
    this.pvpUI = null;
    if (this.match && !this.match.started) this.match = null;
    $('lobby-modal-title').textContent = 'Khu vực (Sảnh)';
    const content = $('lobby-modal-content'); content.replaceChildren();
    const actions = $('lobby-modal-actions'); actions.replaceChildren();

    const intro = document.createElement('p');
    intro.textContent = 'Chọn khu vực để vào phòng đấu, hoặc tạo khu vực mới.';
    const list = document.createElement('div'); list.className = 'pvp-list';
    const loading = document.createElement('p'); loading.className = 'pvp-empty'; loading.textContent = 'Đang tải danh sách khu vực...';
    list.appendChild(loading);
    const notice = document.createElement('p'); notice.className = 'lobby-notice'; notice.setAttribute('aria-live', 'polite');
    const form = document.createElement('div'); form.className = 'pvp-form';
    const input = document.createElement('input');
    input.className = 'pvp-input'; input.type = 'text'; input.maxLength = 24;
    input.placeholder = 'Tên khu vực mới (vd: Miền Tây)'; input.setAttribute('aria-label', 'Tên khu vực mới');
    const add = document.createElement('button'); add.type = 'button'; add.className = 'btn'; add.textContent = 'Tạo khu vực';
    add.onclick = () => this.createLobby(input, notice);
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') this.createLobby(input, notice); });
    form.append(input, add);
    content.append(intro, list, notice, form);

    if (!(await this.ensureOnline(notice))) return;
    await this.seedDefaultLobbies();
    const unsubscribe = onValue(this.pvpLobbiesRef(), (snapshot) => {
      if (this.pvpView !== 'lobbies') return;
      this.renderLobbyList(list, snapshot.val() || {});
    }, (error) => {
      notice.textContent = this.pvpErrorText(error);
      const failed = document.createElement('p'); failed.className = 'pvp-empty';
      failed.textContent = 'Không tải được danh sách khu vực.';
      list.replaceChildren(failed);
    });
    this.pvpUnsubscribers.push(unsubscribe);
  }

  renderLobbyList(listEl, lobbies) {
    const entries = Object.entries(lobbies)
      .map(([id, lobby]) => ({
        id,
        name: (lobby && lobby.name) || 'Khu vực',
        rooms: Object.values((lobby && lobby.rooms) || {}),
      }))
      .sort((a, b) => a.name.localeCompare(b.name, 'vi'));
    listEl.replaceChildren();
    if (!entries.length) {
      const empty = document.createElement('p'); empty.className = 'pvp-empty';
      empty.textContent = 'Chưa có khu vực nào. Hãy tạo khu vực đầu tiên!';
      listEl.appendChild(empty);
      return;
    }
    entries.forEach(({ id, name, rooms }) => {
      const playing = rooms.filter((room) => room && room.status === 'playing').length;
      const button = document.createElement('button');
      button.type = 'button'; button.className = 'pvp-item';
      const title = document.createElement('span'); title.className = 'pvp-item-name'; title.textContent = name;
      const meta = document.createElement('span'); meta.className = 'pvp-item-meta';
      meta.textContent = `${rooms.length} phòng • ${rooms.length - playing} đang chờ • ${playing} đang đấu`;
      button.append(title, meta);
      button.onclick = () => this.showRoomList(id, name);
      listEl.appendChild(button);
    });
  }

  // Tao san 3 khu vuc mac dinh (Mien Bac / Trung / Nam) neu database con trong.
  async seedDefaultLobbies() {
    try {
      const snapshot = await get(this.pvpLobbiesRef());
      if (snapshot.exists()) return;
      await Promise.all(DEFAULT_LOBBIES.map(([id, name]) =>
        runTransaction(this.pvpLobbyRef(id), (current) => current === null
          ? { name, createdBy: this.playerId, createdAt: Date.now() }
          : undefined).catch(() => {})));
    } catch {}
  }

  async createLobby(input, notice) {
    const name = input.value.trim();
    if (!name) { notice.textContent = 'Vui lòng nhập tên khu vực.'; return; }
    if (!(await this.ensureOnline(notice))) return;
    notice.textContent = 'Đang tạo khu vực...';
    try {
      let lobbyId = null;
      for (let attempt = 0; attempt < 5 && !lobbyId; attempt++) {
        const candidate = newRoomCode();
        const result = await runTransaction(this.pvpLobbyRef(candidate), (current) => current === null
          ? { name, createdBy: this.playerId, createdAt: Date.now() }
          : undefined);
        if (result.committed) lobbyId = candidate;
      }
      if (!lobbyId) throw new Error('Không thể tạo khu vực, vui lòng thử lại.');
      input.value = '';
      this.showRoomList(lobbyId, name);
    } catch (error) {
      notice.textContent = this.pvpErrorText(error);
    }
  }

  async authenticate() {
    if (!auth) throw new Error('Hãy điền cấu hình Firebase ở đầu file js/app.js để bật đấu trực tuyến.');
    if (!auth.currentUser) await signInAnonymously(auth);
    this.playerId = auth.currentUser.uid;
  }

  pvpLobbiesRef() { return ref(database, PVP_ROOT); }
  pvpLobbyRef(lobbyId) { return ref(database, `${PVP_ROOT}/${lobbyId}`); }
  pvpRoomsRef(lobbyId) { return ref(database, `${PVP_ROOT}/${lobbyId}/rooms`); }
  pvpRoomRef(lobbyId, roomId) { return ref(database, `${PVP_ROOT}/${lobbyId}/rooms/${roomId}`); }

  // Doi loi Firebase thanh thong bao de hieu (dac biet la loi quyen Rules).
  pvpErrorText(error) {
    const code = String(error && error.code || '').toLowerCase();
    const message = String(error && error.message || '');
    if (code.includes('permission') || /permission|denied/i.test(message)) {
      return 'Firebase từ chối quyền truy cập node "' + PVP_ROOT + '". Hãy mở Firebase Console → Realtime Database → Rules và cấp quyền đọc/ghi cho node này (xem README.md).';
    }
    if (!navigator.onLine) return 'Mất kết nối Internet. Hãy kiểm tra mạng rồi thử lại.';
    return message || 'Không kết nối được tới Firebase. Hãy thử lại.';
  }

  // Dung trong van dau: phong hien tai nam trong khu vuc (lobby) cua tran.
  roomRef(roomId) {
    const id = roomId || this.match?.roomId || this.pvp?.roomId;
    const lobbyId = this.match?.lobbyId || this.pvp?.lobbyId;
    return this.pvpRoomRef(lobbyId, id);
  }

  // ===== Bước 2: danh sách Phòng đấu trong Khu vực =====
  async showRoomList(lobbyId, lobbyName) {
    this.clearPvpListeners();
    this.pvpView = 'rooms';
    this.pvp = { lobbyId, lobbyName, roomId: null, roomName: '' };
    this.pvpUI = null;
    if (this.match && !this.match.started) this.match = null;
    $('lobby-modal-title').textContent = lobbyName || 'Phòng đấu';
    const content = $('lobby-modal-content'); content.replaceChildren();
    const actions = $('lobby-modal-actions'); actions.replaceChildren();

    const intro = document.createElement('p');
    intro.textContent = 'Chọn phòng đấu để vào, hoặc tạo phòng mới trong khu vực này.';
    const list = document.createElement('div'); list.className = 'pvp-list';
    const loading = document.createElement('p'); loading.className = 'pvp-empty'; loading.textContent = 'Đang tải danh sách phòng...';
    list.appendChild(loading);
    const notice = document.createElement('p'); notice.className = 'lobby-notice'; notice.setAttribute('aria-live', 'polite');
    const form = document.createElement('div'); form.className = 'pvp-form';
    const input = document.createElement('input');
    input.className = 'pvp-input'; input.type = 'text'; input.maxLength = 24;
    input.placeholder = 'Tên phòng mới (vd: Phòng Đông Tà)'; input.setAttribute('aria-label', 'Tên phòng mới');
    const add = document.createElement('button'); add.type = 'button'; add.className = 'btn'; add.textContent = 'Tạo phòng';
    add.onclick = () => this.createPvpRoom(input, notice);
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') this.createPvpRoom(input, notice); });
    form.append(input, add);
    content.append(intro, list, notice, form);

    const back = document.createElement('button');
    back.type = 'button'; back.className = 'btn btn-ghost'; back.textContent = '← Về danh sách khu vực';
    back.onclick = () => this.showLobbyList();
    actions.appendChild(back);

    if (!(await this.ensureOnline(notice))) return;
    const unsubscribe = onValue(this.pvpRoomsRef(lobbyId), (snapshot) => {
      if (this.pvpView !== 'rooms') return;
      this.renderRoomList(list, snapshot.val() || {});
    }, (error) => {
      notice.textContent = this.pvpErrorText(error);
      const failed = document.createElement('p'); failed.className = 'pvp-empty';
      failed.textContent = 'Không tải được danh sách phòng.';
      list.replaceChildren(failed);
    });
    this.pvpUnsubscribers.push(unsubscribe);
  }

  renderRoomList(listEl, rooms) {
    const entries = Object.entries(rooms)
      .map(([id, room]) => ({ id, ...(room || {}) }))
      .sort((a, b) => (a.name || '').localeCompare(b.name || '', 'vi'));
    listEl.replaceChildren();
    if (!entries.length) {
      const empty = document.createElement('p'); empty.className = 'pvp-empty';
      empty.textContent = 'Chưa có phòng nào trong khu vực này. Hãy tạo phòng đầu tiên!';
      listEl.appendChild(empty);
      return;
    }
    entries.forEach((room) => {
      const status = room.status === 'playing' ? 'playing' : room.status === 'finished' ? 'finished' : 'waiting';
      const label = { waiting: 'Đang chờ', playing: 'Đang đấu', finished: 'Đã kết thúc' }[status];
      const button = document.createElement('button');
      button.type = 'button'; button.className = 'pvp-item';
      const title = document.createElement('span'); title.className = 'pvp-item-name';
      title.textContent = room.name || 'Phòng đấu';
      const meta = document.createElement('span'); meta.className = 'pvp-item-meta';
      const chip = document.createElement('span'); chip.className = `pvp-chip pvp-chip-${status}`; chip.textContent = label;
      const detail = document.createElement('span');
      detail.textContent = status === 'waiting'
        ? (room.waiting?.id ? `Đang chờ: ${room.waiting.name || 'Kỳ Thủ'}` : 'Phòng trống')
        : status === 'playing' ? 'Có 2 kỳ thủ đang giao đấu' : 'Có thể vào tìm đối thủ mới';
      meta.append(chip, detail);
      button.append(title, meta);
      button.onclick = () => this.showRoomView(room.id, room.name || 'Phòng đấu');
      listEl.appendChild(button);
    });
  }

  async createPvpRoom(input, notice) {
    const name = input.value.trim();
    if (!name) { notice.textContent = 'Vui lòng nhập tên phòng.'; return; }
    if (!(await this.ensureOnline(notice))) return;
    const lobbyId = this.pvp?.lobbyId;
    if (!lobbyId) { notice.textContent = 'Chưa chọn khu vực.'; return; }
    notice.textContent = 'Đang tạo phòng...';
    try {
      let roomId = null;
      for (let attempt = 0; attempt < 5 && !roomId; attempt++) {
        const candidate = newRoomCode();
        const result = await runTransaction(this.pvpRoomRef(lobbyId, candidate), (current) => current === null ? {
          name,
          createdBy: this.playerId,
          createdAt: Date.now(),
          status: 'waiting',
          waiting: null,
          players: null,
          turn: 'red',
          lastMove: null,
          chat: null,
          winner: null,
        } : undefined);
        if (result.committed) roomId = candidate;
      }
      if (!roomId) throw new Error('Không thể tạo phòng, vui lòng thử lại.');
      input.value = '';
      this.showRoomView(roomId, name);
    } catch (error) {
      notice.textContent = this.pvpErrorText(error);
    }
  }

  // ===== Bước 3: vào Phòng đấu → Tìm & ghép đối thủ =====
  showRoomView(roomId, roomName) {
    this.clearPvpListeners();
    this.pvpView = 'room';
    this.pvp = { ...(this.pvp || {}), roomId, roomName };
    this.pvpWaiting = false;
    this.match = { lobbyId: this.pvp.lobbyId, roomId, color: null, started: false };
    $('lobby-modal-title').textContent = roomName || 'Phòng đấu';
    const content = $('lobby-modal-content'); content.replaceChildren();
    const head = document.createElement('p'); head.className = 'pvp-room-head';
    head.textContent = `Khu vực: ${this.pvp.lobbyName || '—'}`;
    const statusEl = document.createElement('p'); statusEl.className = 'pvp-room-status';
    statusEl.textContent = 'Đang tải phòng...';

    // Khung chat với đối thủ ngay trong phòng chờ (dùng chung node chat của phòng với lúc vào ván).
    const chatWrap = document.createElement('div'); chatWrap.className = 'pvp-chat';
    const chatLog = document.createElement('div'); chatLog.id = 'pvp-chat-log'; chatLog.className = 'chat-log';
    chatLog.setAttribute('aria-live', 'polite');
    const chatRow = document.createElement('div'); chatRow.className = 'chat-input-row';
    const chatInput = document.createElement('input');
    chatInput.id = 'pvp-chat-input'; chatInput.className = 'chat-input'; chatInput.type = 'text';
    chatInput.maxLength = 120; chatInput.placeholder = 'Nhắn cho đối thủ...'; chatInput.autocomplete = 'off';
    chatInput.setAttribute('aria-label', 'Tin nhắn phòng chờ');
    const chatSend = document.createElement('button');
    chatSend.id = 'pvp-chat-send'; chatSend.className = 'chat-send'; chatSend.type = 'button'; chatSend.textContent = 'Gửi';
    const submitRoomChat = () => {
      const text = chatInput.value.trim();
      if (!text) return;
      chatInput.value = '';
      this.sendChat(text);
    };
    chatSend.onclick = submitRoomChat;
    chatInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); submitRoomChat(); } });
    chatRow.append(chatInput, chatSend);
    chatWrap.append(chatLog, chatRow);

    const noticeEl = document.createElement('p'); noticeEl.className = 'lobby-notice'; noticeEl.setAttribute('aria-live', 'polite');
    content.append(head, statusEl, chatWrap, noticeEl);
    const actions = $('lobby-modal-actions'); actions.replaceChildren();
    this.pvpUI = { statusEl, noticeEl, actionsEl: actions };
    this.renderRoomActions({ status: 'waiting' });
    const unsubscribe = onValue(this.pvpRoomRef(this.pvp.lobbyId, roomId),
      (snapshot) => this.onPvpRoomSnapshot(snapshot),
      (error) => { noticeEl.textContent = this.pvpErrorText(error); });
    this.pvpUnsubscribers.push(unsubscribe);
    this.listenToRoomChat();
  }

  // Callback duy nhất cho node phòng: cập nhật UI phòng chờ VÀ điều khiển ván đấu.
  onPvpRoomSnapshot(snapshot) {
    const room = snapshot.val();
    const roomId = this.pvp?.roomId;
    if (!room) {
      if (this.match && this.match.roomId === roomId && !this.match.started) {
        const { lobbyId, lobbyName } = this.pvp || {};
        this.resetOnlineMatch();
        if (lobbyId) this.showRoomList(lobbyId, lobbyName); else this.showLobbyList();
      }
      return;
    }
    this.roomData = room;
    if (this.match?.started) {
      this.updatePlayerLabels(room);
      if (room.status === 'playing') this.handleOpponentDisconnect(room);
      if (room.status === 'finished' && !this.over) {
        const won = room.winner === roomSide(this.match.color);
        this.endGame(won ? 'win' : room.winner ? 'lose' : 'draw',
          won ? 'Đối thủ đã thoát trận — Bạn thắng!' : room.winner ? 'Bạn đã thua ván đấu.' : 'Ván đấu kết thúc hòa.');
      }
      return;
    }
    if (this.pvpView !== 'room') return;
    const side = room.players?.red?.id === this.playerId ? 'red'
      : room.players?.black?.id === this.playerId ? 'black' : null;
    if (room.status === 'playing' && side) { this.startOnlineGame(room); return; }
    this.pvpWaiting = room.waiting?.id === this.playerId;
    this.renderRoomStatus(room);
  }

  renderRoomStatus(room) {
    const ui = this.pvpUI; if (!ui) return;
    if (room.status === 'playing') ui.statusEl.textContent = 'Phòng đang có ván đấu. Hãy quay lại sau hoặc chọn phòng khác.';
    else if (this.pvpWaiting) ui.statusEl.textContent = 'Bạn đang chờ đối thủ trong phòng này...';
    else if (room.waiting?.id) ui.statusEl.textContent = `Đang có người chờ: ${room.waiting.name || 'Kỳ Thủ'}. Bấm "Tìm đối thủ" để ghép cặp ngay.`;
    else ui.statusEl.textContent = 'Phòng hiện chưa có ai. Bấm "Tìm đối thủ" để bắt đầu.';
    this.renderRoomActions(room);
  }

  renderRoomActions(room) {
    const ui = this.pvpUI; if (!ui) return;
    const actions = ui.actionsEl; actions.replaceChildren();
    const playing = room?.status === 'playing';
    const primary = document.createElement('button');
    primary.type = 'button'; primary.className = 'btn';
    if (playing) {
      primary.textContent = 'Phòng đang đấu';
      primary.disabled = true;
    } else if (this.pvpWaiting) {
      primary.textContent = 'Hủy tìm';
      primary.onclick = () => this.cancelSearch();
    } else {
      primary.textContent = 'Tìm đối thủ';
      primary.onclick = () => this.searchOpponent();
    }
    const leave = document.createElement('button');
    leave.type = 'button'; leave.className = 'btn btn-ghost'; leave.textContent = 'Rời phòng';
    leave.onclick = () => this.leaveRoomView();
    actions.append(primary, leave);
  }

  // Ghép đối thủ bằng 1 transaction atomic trên toàn node phòng:
  //  - Nếu đã có người khác đang chờ (waiting.id !== mình) => ghép cặp, chia ghế Đỏ/Đen, chuyển 'playing'.
  //  - Nếu chưa có ai => ghi mình vào 'waiting' và chờ (không bao giờ tự ghép với chính mình).
  async searchOpponent() {
    const ui = this.pvpUI; if (!ui || !this.match) return;
    const notice = ui.noticeEl;
    const { lobbyId, roomId } = this.pvp;
    if (!(await this.ensureOnline(notice))) return;
    notice.textContent = 'Đang tìm đối thủ...';
    try {
      const roomRef = this.pvpRoomRef(lobbyId, roomId);
      const result = await runTransaction(roomRef, (room) => {
        if (!room) return undefined;                      // phòng đã bị xóa
        if (room.status === 'playing') return undefined;   // đang có ván, không vào được
        const waiting = room.waiting;
        if (waiting && waiting.id && waiting.id !== this.playerId) {
          room.players = {
            red: { id: waiting.id, name: waiting.name || 'Kỳ Thủ 1', online: true },
            black: { id: this.playerId, name: 'Kỳ Thủ 2', online: true },
          };
          room.status = 'playing';
          room.waiting = null;
          room.turn = 'red';
          room.lastMove = null;
          room.winner = null;
          room.startedAt = Date.now();
          return room;   // giu nguyen 'chat' de cuoc tro chuyen luc cho tiep tuc vao van
        }
        if (room.status !== 'waiting') {                   // phòng vừa xong ván cũ -> dọn bàn, về trạng thái chờ
          room.status = 'waiting';
          room.players = null;
          room.turn = 'red';
          room.lastMove = null;
          room.chat = null;
          room.winner = null;
        }
        room.waiting = { id: this.playerId, name: 'Kỳ Thủ', at: Date.now() };
        return room;
      });
      if (!result.committed) {
        notice.textContent = 'Không thể vào phòng lúc này (phòng đang có ván hoặc vừa bị xóa). Hãy thử lại.';
        return;
      }
      const room = result.snapshot.val() || {};
      const paired = room.players?.red?.id === this.playerId || room.players?.black?.id === this.playerId;
      if (paired) {
        notice.textContent = 'Đã tìm thấy đối thủ! Đang vào ván...';
      } else {
        // Đang chờ: nếu đóng tab / mất mạng thì Realtime Database tự xóa trạng thái chờ.
        await onDisconnect(child(roomRef, 'waiting')).remove().catch(() => {});
        notice.textContent = 'Hiện chưa có đối thủ nào trong phòng, đang chờ người chơi khác...';
      }
    } catch (error) {
      notice.textContent = this.pvpErrorText(error);
    }
  }

  // Xóa trạng thái chờ của mình (nếu có) bằng transaction để không đụng vào người khác.
  async clearWaiting(lobbyId, roomId) {
    try {
      const roomRef = this.pvpRoomRef(lobbyId, roomId);
      await runTransaction(roomRef, (room) => {
        if (!room || room.status === 'playing') return undefined;
        if (room.waiting?.id !== this.playerId) return undefined;
        room.waiting = null;
        return room;
      });
      await onDisconnect(child(roomRef, 'waiting')).cancel().catch(() => {});
    } catch {}
  }

  async cancelSearch() {
    const ui = this.pvpUI; if (!ui || !this.pvp?.roomId) return;
    await this.clearWaiting(this.pvp.lobbyId, this.pvp.roomId);
    this.pvpWaiting = false;
    ui.noticeEl.textContent = 'Đã hủy tìm đối thủ.';
    if (this.roomData) this.renderRoomStatus(this.roomData);
    else this.renderRoomActions({ status: 'waiting' });
  }

  // Chỉ xóa phòng khi phòng trống (chưa có ván), không còn ai chờ và mình là người tạo phòng.
  async removeRoomIfEmpty(lobbyId, roomId) {
    try {
      await runTransaction(this.pvpRoomRef(lobbyId, roomId), (room) => {
        if (!room) return undefined;
        if (room.status === 'playing') return undefined;
        if (room.waiting?.id) return undefined;
        if (room.players?.red?.id || room.players?.black?.id) return undefined;
        if (room.createdBy !== this.playerId) return undefined;
        return null;
      });
    } catch {}
  }

  async leaveRoomView() {
    const { lobbyId, lobbyName } = this.pvp || {};
    if (this.match && !this.match.started) await this.leaveOnlineMatch();
    if (lobbyId) this.showRoomList(lobbyId, lobbyName); else this.showLobbyList();
  }

  // ---------- Chat với đối thủ (dùng chung node chat của phòng) ----------
  myChatName() {
    const side = this.match?.color ? roomSide(this.match.color) : null;
    return (side && this.roomData?.players?.[side]?.name) || 'Kỳ Thủ';
  }

  scrollChatLog(containerId) {
    const log = $(containerId);
    if (log) log.scrollTop = log.scrollHeight;
  }

  // Vẽ 1 tin nhắn vào khung chat (dùng cho cả popup trong ván và khung chat phòng chờ).
  appendChatMessage(containerId, message, mine) {
    const log = $(containerId);
    if (!log || !message || typeof message.text !== 'string') return;
    const row = document.createElement('div');
    row.className = 'chat-msg ' + (mine ? 'mine' : 'theirs');
    const who = document.createElement('span'); who.className = 'chat-who';
    who.textContent = mine ? 'Bạn' : (message.name || 'Đối thủ');
    const body = document.createElement('span'); body.className = 'chat-text';
    body.textContent = message.text;
    row.append(who, body);
    log.appendChild(row);
    while (log.children.length > 60) log.removeChild(log.firstElementChild);
    log.scrollTop = log.scrollHeight;
  }

  renderChatLog(containerId, chat) {
    const log = $(containerId);
    if (!log) return;
    log.replaceChildren();
    Object.values(chat || {}).forEach((message) =>
      this.appendChatMessage(containerId, message, message.playerId === this.playerId));
  }

  // Nhận tin nhắn mới của phòng (của đối thủ hoặc của chính mình) và hiển thị ở cả 2 khung chat.
  onChatMessage(message) {
    if (!message || typeof message.text !== 'string') return;
    const mine = message.playerId === this.playerId;
    this.appendChatMessage('chat-log', message, mine);
    this.appendChatMessage('pvp-chat-log', message, mine);
    if (!mine && this.match?.started && !this.over) this.bubble('bubble-opp', message.text);
  }

  // Nghe chat của phòng ngay từ lúc vào phòng chờ (trước khi vào ván).
  listenToRoomChat() {
    const unsubscribe = onChildAdded(child(this.roomRef(), 'chat'), (snapshot) => this.onChatMessage(snapshot.val()));
    this.pvpUnsubscribers.push(unsubscribe);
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
    const side = room.players?.red?.id === this.playerId ? 'red'
      : room.players?.black?.id === this.playerId ? 'black' : null;
    if (!side) return;
    if (!this.match) this.match = { lobbyId: this.pvp?.lobbyId, roomId: this.pvp?.roomId };
    this.match.started = true;
    this.match.color = side === 'red' ? RED : BLACK;
    this.playerColor = this.match.color;
    this.adapter.resign();
    this.engine.reset();
    this.engine.turn = room.turn === 'black' ? BLACK : RED;
    this.over = false; this.thinking = false; this.selected = null; this.moves = []; this.last = null;
    this.processedMoveId = room.lastMove?.moveId || null;
    this.time = { [RED]: TIME_LIMIT, [BLACK]: TIME_LIMIT };
    this.turnTime = TURN_LIMIT;
    this.setFlipped(this.playerColor === BLACK);
    $('lobby-screen').hidden = true;
    $('game-screen').hidden = false;
    $('lobby-modal').hidden = true;
    $('check-banner').hidden = true;
    $('chat-panel').hidden = true; $('emoji-panel').hidden = true;
    clearInterval(this.timer);
    this.timer = setInterval(() => this.tick(), 1000);
    this.updatePlayerLabels(room);
    this.render(); this.renderClocks();
    this.listenToMoves();
    // Chat trong van: tai lai lich su tin nhan cua phong (ke ca tin nhan luc cho doi thu).
    this.renderChatLog('chat-log', room.chat);
    // Ván đã bắt đầu: bỏ đăng ký dọn trạng thái chờ, thay bằng báo offline khi rớt mạng / đóng tab.
    onDisconnect(child(this.roomRef(), 'waiting')).cancel().catch(() => {});
    onDisconnect(child(this.roomRef(), `players/${side}/online`)).set(false).catch(() => {});
  }

  listenToMoves() {
    const unsubscribe = onValue(child(this.roomRef(), 'lastMove'), (snapshot) => {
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
    const message = String(text == null ? '' : text).trim();
    if (!message) return;
    // Trong ván (hoặc chơi với máy): hiện bong bóng ngay; còn lúc chờ trong phòng PvP thì chỉ ghi vào khung chat.
    if (!this.match || this.match.started) this.bubble('bubble-me', message);
    if (!this.match || !database) {
      // Chơi với máy (không có phòng online): chỉ ghi vào khung chat của máy, không gửi lên Firebase.
      this.appendChatMessage('chat-log', { text: message }, true);
      return;
    }
    try {
      await set(push(child(this.roomRef(), 'chat')), {
        playerId: this.playerId,
        name: this.myChatName(),
        text: message,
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
    const { lobbyId, roomId, color } = this.match;
    try {
      if (this.match.started && this.roomData?.status === 'playing') {
        await update(this.roomRef(roomId), { status: 'finished', winner: color === RED ? 'black' : 'red' });
      } else if (!this.match.started) {
        // Chưa vào ván: chỉ dọn trạng thái chờ của mình và xóa phòng nếu phòng trống và do mình tạo.
        await this.clearWaiting(lobbyId, roomId);
        await this.removeRoomIfEmpty(lobbyId, roomId);
      }
    } catch {}
    this.resetOnlineMatch();
  }

  resetOnlineMatch() {
    this.roomUnsubscribers.forEach((unsubscribe) => unsubscribe());
    this.roomUnsubscribers = [];
    this.clearPvpListeners();
    this.match = null; this.roomData = null; this.playerColor = RED;
    this.pvpWaiting = false;
    this.setFlipped(false);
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
    let c = Math.round((p.x - MX) / CELL), r = Math.round((p.y - MY) / CELL);
    if (!BoardEngine.inside(r, c)) return;
    if (this.flipped) { r = ROWS - 1 - r; c = COLS - 1 - c; }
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
      el('circle', { cx: this.viewX(this.last.from[1]), cy: this.viewY(this.last.from[0]), r: 5, class: 'last-from' }, g);
    }
    if (e.isInCheck(e.turn)) {
      const k = e.findKing(e.turn);
      if (k) el('circle', { cx: this.viewX(k[1]), cy: this.viewY(k[0]), r: 19, class: 'king-check' }, g);
    }
    for (let r = 0; r < 10; r++) for (let c = 0; c < 9; c++) {
      const p = e.at(r, c); if (!p) continue;
      if (this.animatingMove && this.animatingMove.to[0] === r && this.animatingMove.to[1] === c) continue;
      const red = colorOf(p) === RED;
      const grp = el('g', { class: 'piece' + (this.selected && this.selected[0] === r && this.selected[1] === c ? ' selected' : '') }, g);
      const x = this.viewX(c), y = this.viewY(r);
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
      const x = this.viewX(from[1]), y = this.viewY(from[0]);
      const moving = el('g', { class: 'piece remote-move', transform: `translate(${x} ${y})` }, g);
      el('circle', { cx: 0, cy: 6, r: 18.5, class: 'piece-side' }, moving);
      el('circle', { cx: 0, cy: 0, r: 18.5, class: 'piece-body' }, moving);
      el('circle', { cx: 0, cy: 0, r: 16, class: 'piece-ring' }, moving);
      const label = el('text', { x: 0, y: 1, class: 'piece-text ' + (red ? 'red' : 'black') }, moving);
      label.textContent = CHARS[piece.toUpperCase()][red ? 0 : 1];
      const animation = el('animateTransform', {
        attributeName: 'transform', type: 'translate', from: '0 0',
        to: `${this.viewX(to[1]) - x} ${this.viewY(to[0]) - y}`, dur: '240ms', fill: 'freeze',
      }, moving);
      animation.beginElement();
    }
    for (const [r, c] of this.moves) {
      const hx = this.viewX(c), hy = this.viewY(r);
      if (e.at(r, c)) el('circle', { cx: hx, cy: hy, r: 21, class: 'hint-capture' }, g);
      else el('circle', { cx: hx, cy: hy, r: 6, class: 'hint-dot' }, g);
    }
  }
}

window.addEventListener('DOMContentLoaded', () => { window.app = new App(); });
document.addEventListener('gesturestart', (e) => e.preventDefault());
document.addEventListener('dblclick', (e) => e.preventDefault());
