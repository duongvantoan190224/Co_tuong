import { BoardEngine, RED, BLACK, ROWS, COLS, colorOf } from './engine.js?v=17';
import { LocalBotAdapter } from './adapter.js?v=17';
import { LEVELS } from './ai.js?v=17';
import { getAuth, signInAnonymously } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js';
import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js';
import {
  child, get, getDatabase, onChildAdded, onDisconnect, onValue, push, ref, runTransaction, serverTimestamp, set, update,
} from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-database.js';

const NS = 'http://www.w3.org/2000/svg';
const CELL = 40, MX = 30, MY = 30;
// Phải khớp với ?v= trong index.html để GitHub Pages không phục vụ JS cũ từ cache.
const APP_VERSION = '17';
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

// ---------- Nhận diện thiết bị: phone / tablet / desktop ----------
// Kết hợp với CSS (html[data-device=...] + @media):
//   phone   : < 768px           -> GIỮ NGUYÊN giao diện iPhone hiện tại
//   tablet  : 768px – 1199px    -> container rộng, modal/chữ/nút lớn hơn
//             (máy cảm ứng màn hình lớn như iPad ngang cũng xếp vào tablet)
//   desktop : >= 1200px có chuột -> bố cục ngang: bàn cờ + bảng điều khiển bên phải
const DEVICE_MIN_TABLET = 768;
const DEVICE_MIN_DESKTOP = 1200;
const TouchQuery = window.matchMedia('(pointer: coarse)');
const HoverQuery = window.matchMedia('(hover: hover)');
function detectDevice() {
  const w = window.innerWidth, h = window.innerHeight;
  let device = 'phone';
  if (w >= DEVICE_MIN_TABLET) {
    device = (w < DEVICE_MIN_DESKTOP || (TouchQuery.matches && !HoverQuery.matches)) ? 'tablet' : 'desktop';
  }
  return { device, orientation: h >= w ? 'portrait' : 'landscape' };
}
function applyDeviceAttributes() {
  const { device, orientation } = detectDevice();
  const root = document.documentElement;
  if (root.dataset.device !== device) root.dataset.device = device;
  if (root.dataset.orientation !== orientation) root.dataset.orientation = orientation;
  return device;
}
// Đặt sớm để CSS áp đúng layout ngay từ đầu (module chạy sau khi HTML đã được parse).
applyDeviceAttributes();
// Tên ô cờ dạng a1..i10 cho lịch sử nước đi (cột a-i, hàng 1-10 từ dưới lên).
const cellName = ([r, c]) => `${'abcdefghi'[c]}${10 - r}`;
// ---------- Cấu trúc Realtime Database cho Đấu Đối Kháng (PvP) ----------
// pvp_lobbies/{lobbyId}: { name, createdBy, createdAt, rooms: { {roomId}: {...} } }
// pvp_lobbies/{lobbyId}/rooms/{roomId}: {
//   name, createdBy, createdAt,
//   status: 'waiting' | 'ready' | 'playing' | 'finished',
//   players: {
//     red:   { id, clientId, name, online, at },   // id = Firebase uid, clientId = định danh TAB/phiên
//     black: { id, clientId, name, online, at },
//   } | null,
//   waiting: null (đã bỏ - giữ lại chỉ để đọc dữ liệu cũ),
//   turn, lastMove, chat, winner, startedAt,
// }
// Ghi chú: 'id' (uid ẩn danh của Firebase) được DÙNG CHUNG cho mọi tab trên cùng một trình duyệt
// (Firebase Auth lưu phiên trong IndexedDB), nên KHÔNG thể dùng 'id' để phân biệt 2 người chơi
// đang mở 2 tab. Vì vậy mọi so khớp "ai là ai" trong phòng dùng 'clientId' (mỗi tab một giá trị,
// lưu trong sessionStorage nên tải lại trang vẫn giữ nguyên ghế đang ngồi).
// Node goc tren Realtime Database. Neu Rules cua ban chua mo 'pvp_lobbies', hay cap nhat Rules
// (xem README.md) hoac doi PVP_ROOT sang mot node khac duoc phep doc/ghi.
const PVP_ROOT = 'pvp_lobbies';
const DEFAULT_LOBBIES = [
  ['mien-bac', 'Miền Bắc'],
  ['mien-trung', 'Miền Trung'],
  ['mien-nam', 'Miền Nam'],
];
const newPlayerId = () => window.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`;
// Định danh TAB: lưu trong sessionStorage nên mỗi tab có giá trị riêng (2 tab cùng trình duyệt
// vẫn ghép cặp được) nhưng tải lại trang trong cùng tab thì giữ nguyên ghế đang ngồi.
const PVP_CLIENT_KEY = 'cotuong_pvp_client';
const tabClientId = () => {
  try {
    const saved = sessionStorage.getItem(PVP_CLIENT_KEY);
    if (saved) return saved;
    const id = newPlayerId();
    sessionStorage.setItem(PVP_CLIENT_KEY, id);
    return id;
  } catch { return newPlayerId(); }
};
// Tên hiển thị riêng cho từng tab/thiết bị (lưu theo phiên để tab mới luôn có tên khác).
const PVP_NAME_KEY = 'cotuong_pvp_name';
const newPlayerName = () => {
  const pick = () => `Kỳ Thủ ${Math.floor(1000 + Math.random() * 9000)}`;
  try {
    const saved = sessionStorage.getItem(PVP_NAME_KEY);
    if (saved) return saved;
    const name = pick();
    sessionStorage.setItem(PVP_NAME_KEY, name);
    return name;
  } catch { return pick(); }
};
// Ghế Đỏ/Đen của phòng (chịu được dữ liệu cũ chỉ có 'waiting' hoặc node rỗng).
const roomSeats = (room) => {
  const players = (room && typeof room.players === 'object' && room.players) || {};
  const pick = (side) => (players[side] && typeof players[side] === 'object' ? players[side] : null);
  return { red: pick('red'), black: pick('black') };
};
const roomSeatCount = (room) => { const s = roomSeats(room); return [s.red, s.black].filter(Boolean).length; };
const roomStatus = (status) => (status === 'playing' || status === 'ready' || status === 'finished' ? status : 'waiting');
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
    // clientId: định danh TAB/phiên hiện tại. Khác nhau giữa 2 tab cùng trình duyệt (khác với
    // uid ẩn danh của Firebase - vốn bị dùng chung), nhờ vậy 2 tab vẫn ghép cặp được với nhau.
    this.clientId = tabClientId();
    this.playerName = newPlayerName();
    this.playerColor = RED;
    this.flipped = false;
    this.match = null;
    this.roomData = null;
    this.roomUnsubscribers = [];
    this.pvpUnsubscribers = [];
    this.pvp = { lobbyId: null, lobbyName: '', roomId: null, roomName: '' };
    this.pvpView = null;
    this.pvpUI = null;
    this.mySeat = null;        // 'red' | 'black' | null - ghế của mình trong phòng đang mở
    this.pvpWantSeat = false;  // true: tự nhận ghế khi vào phòng / bấm "Tìm đối thủ"
    this.joinInFlight = false;
    this.lastJoinAttempt = 0;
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
    // Dự phòng cho trình duyệt không phát PointerEvent (chuột vẫn chơi được).
    if (!window.PointerEvent) {
      this.svg.addEventListener('mousedown', (e) => this.onTap(e));
      this.svg.addEventListener('touchstart', (e) => this.onTap((e.touches && e.touches[0]) || e), { passive: true });
    }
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

    // --- Bảng điều khiển bên phải (chỉ hiển thị ở layout desktop) ---
    const sideInput = $('side-chat-input');
    const submitSideChat = () => {
      const text = sideInput.value.trim();
      if (!text) return;
      sideInput.value = '';
      this.sendChat(text);
    };
    $('side-chat-send').onclick = submitSideChat;
    sideInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); submitSideChat(); } });
    $('side-new').onclick = () => {
      if (this.match) this.returnToLobby();
      else this.newGame();
    };
    $('side-resign').onclick = () => { if (!this.over) this.endGame('lose', 'Bạn đã xin thua.'); };
    $('side-lobby').onclick = () => this.returnToLobby();
  }

  // ---------- Bảng điều khiển bên phải (desktop) ----------
  // Vẽ lại lịch sử nước đi từ engine.history.
  renderMoveList() {
    const list = $('move-list'); if (!list) return;
    const hist = this.engine.history || [];
    list.replaceChildren();
    if (!hist.length) {
      const li = document.createElement('li');
      li.className = 'move-empty';
      li.textContent = 'Chưa có nước đi nào.';
      list.appendChild(li);
      return;
    }
    hist.forEach((m, i) => {
      const red = m.color === RED;
      const li = document.createElement('li');
      li.className = 'move-row ' + (red ? 'red' : 'black');
      const no = document.createElement('span'); no.className = 'move-no';
      no.textContent = `${Math.floor(i / 2) + 1}${i % 2 === 0 ? '.' : '…'}`;
      const piece = document.createElement('span'); piece.className = 'move-piece';
      piece.textContent = CHARS[m.piece.toUpperCase()][red ? 0 : 1];
      const text = document.createElement('span'); text.className = 'move-text';
      text.textContent = `${cellName(m.from)} → ${cellName(m.to)}` +
        // quân bị ăn luôn thuộc phe đối phương của bên vừa đi
        (m.captured ? ` ×${CHARS[m.captured.toUpperCase()][red ? 1 : 0]}` : '');
      li.append(no, piece, text);
      list.appendChild(li);
    });
    list.scrollTop = list.scrollHeight;
  }

  // Thông tin 2 kỳ thủ + trạng thái ván trong bảng điều khiển.
  renderSidePanel() {
    const redName = $('side-red-name'); if (!redName) return;
    const myName = $('me-name').textContent || 'Bạn';
    const oppName = $('opp-name').textContent || 'Đối thủ';
    redName.textContent = this.playerColor === RED ? myName : oppName;
    $('side-black-name').textContent = this.playerColor === BLACK ? myName : oppName;
    const turnText = (color) => (this.over ? '—' : this.engine.turn === color ? 'Đang đi' : 'Chờ lượt');
    $('side-red-state').textContent = turnText(RED);
    $('side-black-state').textContent = turnText(BLACK);
    const active = (color) => !this.over && this.engine.turn === color;
    $('side-red').classList.toggle('turn', active(RED));
    $('side-black').classList.toggle('turn', active(BLACK));

    const status = $('side-status');
    if (status) {
      if (this.match && this.match.roomId) {
        const label = { waiting: 'Đang chờ', ready: 'Sẵn sàng', playing: 'Đang giao đấu', finished: 'Đã kết thúc' }[roomStatus(this.roomData?.status)];
        const parts = [`Phòng "${this.pvp?.roomName || '—'}"`];
        if (this.pvp?.lobbyName) parts.push(this.pvp.lobbyName);
        parts.push(label);
        status.textContent = parts.join(' • ');
      } else {
        status.textContent = `Đấu với máy • Cấp độ ${LEVELS[this.level]?.label || this.level}`;
      }
    }
  }

  // Gọi khi đổi kích thước / xoay máy: vẽ lại phần phụ thuộc layout.
  syncLayout() {
    this.renderSidePanel();
    this.renderMoveList();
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
    content.dataset.view = 'dialog';
    content.replaceChildren();
    const p = document.createElement('p'); p.textContent = message;
    content.appendChild(p);
    $('lobby-modal-actions').replaceChildren();
    $('lobby-modal').hidden = false;
  }

  openSettingsDialog() {
    $('lobby-modal-title').textContent = 'Cài đặt';
    const content = $('lobby-modal-content'); content.dataset.view = 'dialog'; content.replaceChildren();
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
    this.pvpWantSeat = false;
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
    this.mySeat = null;
    if (this.match && !this.match.started) this.match = null;
    $('lobby-modal-title').textContent = 'Khu vực (Sảnh)';
    const content = $('lobby-modal-content'); content.dataset.view = 'lobbies'; content.replaceChildren();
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
    this.mySeat = null;
    if (this.match && !this.match.started) this.match = null;
    $('lobby-modal-title').textContent = lobbyName || 'Phòng đấu';
    const content = $('lobby-modal-content'); content.dataset.view = 'rooms'; content.replaceChildren();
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
      const status = roomStatus(room.status);
      const seats = roomSeats(room);
      const count = roomSeatCount(room);
      const names = [seats.red, seats.black].filter(Boolean).map((seat) => seat.name || 'Kỳ Thủ');
      const label = { waiting: 'Đang chờ', ready: 'Sẵn sàng', playing: 'Đang đấu', finished: 'Đã kết thúc' }[status];
      const button = document.createElement('button');
      button.type = 'button'; button.className = 'pvp-item';
      const title = document.createElement('span'); title.className = 'pvp-item-name';
      title.textContent = room.name || 'Phòng đấu';
      const meta = document.createElement('span'); meta.className = 'pvp-item-meta';
      const chip = document.createElement('span'); chip.className = `pvp-chip pvp-chip-${status}`; chip.textContent = label;
      const detail = document.createElement('span'); detail.className = 'pvp-item-detail';
      detail.textContent = status === 'playing'
        ? `${count}/2 kỳ thủ đang giao đấu`
        : status === 'ready' ? `${count}/2 kỳ thủ: ${names.join(' vs ')}`
          : status === 'finished' ? `${count}/2 • ván trước đã kết thúc`
            : count ? `${count}/2 • đang chờ: ${names[0]}` : '0/2 • Phòng trống';
      const hasOnline = [seats.red, seats.black].some((seat) => seat && seat.online !== false);
      if (status === 'waiting' && count && !hasOnline) detail.textContent = '0/2 • Phòng trống';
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

  // ===== Bước 3: vào Phòng đấu → tự nhận ghế Đỏ/Đen, ghép cặp & bắt đầu =====
  showRoomView(roomId, roomName) {
    this.clearPvpListeners();
    this.pvpView = 'room';
    this.pvp = { ...(this.pvp || {}), roomId, roomName };
    this.match = { lobbyId: this.pvp.lobbyId, roomId, color: null, started: false };
    this.mySeat = null;
    this.pvpWantSeat = true;     // vào phòng là tự động xin 1 ghế, không cần bấm "Tìm đối thủ"
    this.lastJoinAttempt = 0;
    this.joinInFlight = false;
    $('lobby-modal-title').textContent = roomName || 'Phòng đấu';
    const content = $('lobby-modal-content'); content.dataset.view = 'room'; content.replaceChildren();
    const head = document.createElement('p'); head.className = 'pvp-room-head';
    head.textContent = `Khu vực: ${this.pvp.lobbyName || '—'}`;
    const statusEl = document.createElement('div'); statusEl.className = 'pvp-room-status';
    statusEl.textContent = 'Đang vào phòng...';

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
    this.renderRoomActions(null);          // null: đang vào phòng (chưa có dữ liệu)
    const unsubscribe = onValue(this.pvpRoomRef(this.pvp.lobbyId, roomId),
      (snapshot) => this.onPvpRoomSnapshot(snapshot),
      (error) => { noticeEl.textContent = this.pvpErrorText(error); });
    this.pvpUnsubscribers.push(unsubscribe);
    this.listenToRoomChat();
    this.joinRoomSeat();                   // tự nhận ghế ngay khi vào phòng
  }

  // Ghế của mình trong phòng: so theo clientId (KHÔNG so theo uid vì 2 tab cùng trình duyệt
  // dùng chung uid Firebase ẩn danh -> sẽ không bao giờ ghép cặp được).
  seatOf(room) {
    const seats = roomSeats(room);
    if (seats.red && seats.red.clientId === this.clientId) return 'red';
    if (seats.black && seats.black.clientId === this.clientId) return 'black';
    return null;
  }

  hasFreeSeat(room) {
    const seats = roomSeats(room);
    return ['red', 'black'].some((side) => {
      const seat = seats[side];
      return !seat || seat.online === false || seat.clientId === this.clientId;
    });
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
    this.mySeat = this.seatOf(room);
    if (room.status === 'playing' && this.mySeat) { this.startOnlineGame(room); return; }
    this.renderRoomStatus(room);
    this.maybeAutoJoin(room);
  }

  // Nếu mình chưa có ghế (vừa vào phòng, hoặc đối thủ vừa rời ghế) thì tự nhận ghế trống.
  maybeAutoJoin(room) {
    if (!this.pvpWantSeat || this.match?.started) return;
    if (room.status === 'playing') return;
    if (this.mySeat) return;
    if (!this.hasFreeSeat(room)) return;
    if (this.joinInFlight) return;
    if (Date.now() - this.lastJoinAttempt < 1200) return;
    this.joinRoomSeat();
  }

  renderRoomStatus(room) {
    const ui = this.pvpUI; if (!ui) return;
    const seats = roomSeats(room);
    const count = roomSeatCount(room);
    const bothOnline = !!(seats.red && seats.black && seats.red.online !== false && seats.black.online !== false);
    ui.statusEl.replaceChildren();

    const board = document.createElement('div'); board.className = 'pvp-seats';
    const seatRow = (side, seat) => {
      const row = document.createElement('div');
      row.className = `pvp-seat pvp-seat-${side}` + (this.mySeat === side ? ' mine' : '');
      const avatar = document.createElement('img');
      avatar.className = 'pvp-seat-avatar';
      avatar.src = side === 'red' ? 'assets/general-red.svg' : 'assets/general-black.svg';
      avatar.alt = side === 'red' ? 'Tướng đỏ' : 'Tướng đen';
      const info = document.createElement('div'); info.className = 'pvp-seat-info';
      const label = document.createElement('span'); label.className = 'pvp-seat-label';
      label.textContent = side === 'red' ? 'Đỏ' : 'Đen';
      const name = document.createElement('span'); name.className = 'pvp-seat-name';
      name.textContent = seat ? `${seat.name || 'Kỳ Thủ'}${this.mySeat === side ? ' (Bạn)' : ''}` : 'Trống';
      const state = document.createElement('span');
      state.className = 'pvp-seat-state' + (seat ? (seat.online === false ? ' off' : ' on') : '');
      state.textContent = seat ? (seat.online === false ? 'Ngoại tuyến' : 'Trực tuyến') : 'Đang chờ';
      info.append(label, name, state);
      row.append(avatar, info);
      return row;
    };
    board.append(seatRow('red', seats.red), seatRow('black', seats.black));

    const status = roomStatus(room.status);
    let line;
    if (status === 'playing') line = this.mySeat ? 'Ván đấu đang diễn ra.' : 'Phòng đang có ván đấu. Hãy chọn phòng khác hoặc quay lại sau.';
    else if (!this.mySeat && count >= 2) line = 'Phòng đã đủ 2 kỳ thủ. Hãy chọn phòng khác hoặc chờ ván kết thúc.';
    else if (count >= 2 && bothOnline) line = 'Đủ 2 kỳ thủ — bấm "Bắt đầu đấu" để vào bàn cờ.';
    else if (count >= 2) line = 'Đủ 2 kỳ thủ nhưng một bên đang mất kết nối — chờ kết nối lại...';
    else if (count === 1) line = 'Bạn đang chờ đối thủ thứ 2 vào phòng...';
    else line = 'Phòng đang trống.';

    const summary = document.createElement('p'); summary.className = 'pvp-room-line';
    summary.textContent = `${count}/2 kỳ thủ • ${line}`;
    ui.statusEl.append(board, summary);
    this.renderRoomActions(room);
  }

  renderRoomActions(room) {
    const ui = this.pvpUI; if (!ui) return;
    const actions = ui.actionsEl; actions.replaceChildren();
    const primary = document.createElement('button');
    primary.type = 'button'; primary.className = 'btn';

    if (!room) {                                   // chưa có dữ liệu phòng
      primary.textContent = 'Đang vào phòng...';
      primary.disabled = true;
    } else if (roomStatus(room.status) === 'playing') {
      primary.textContent = 'Phòng đang đấu';
      primary.disabled = true;
    } else if (this.mySeat) {
      const seats = roomSeats(room);
      const count = roomSeatCount(room);
      const bothOnline = !!(seats.red && seats.black && seats.red.online !== false && seats.black.online !== false);
      if (count >= 2) {
        primary.textContent = 'Bắt đầu đấu';
        primary.disabled = !bothOnline;
        primary.onclick = () => this.startMatch();
      } else {
        primary.textContent = 'Hủy tìm';
        primary.onclick = () => this.cancelSearch();
      }
    } else if (this.hasFreeSeat(room)) {
      primary.textContent = 'Tìm đối thủ';
      primary.onclick = () => this.searchOpponent();
    } else {
      primary.textContent = 'Phòng đã đủ người';
      primary.disabled = true;
    }

    const leave = document.createElement('button');
    leave.type = 'button'; leave.className = 'btn btn-ghost'; leave.textContent = 'Rời phòng';
    leave.onclick = () => this.leaveRoomView();
    actions.append(primary, leave);
  }

  // Tự nhận ghế trống trong phòng (Đỏ trước, rồi Đen) bằng 1 transaction atomic:
  //  - Chưa ai ngồi / ghế kia trống (hoặc người kia đã offline) => ngồi vào, status 'waiting'.
  //  - Đủ 2 ghế của 2 clientId khác nhau => status 'ready' (hiện 2/2 + nút "Bắt đầu đấu" ở cả 2 bên).
  //  - Phòng vừa xong ván cũ => dọn bàn rồi cho ván mới.
  async joinRoomSeat() {
    if (this.joinInFlight || this.match?.started) return false;
    const ui = this.pvpUI;
    const { lobbyId, roomId } = this.pvp || {};
    if (!ui || !lobbyId || !roomId) return false;
    const notice = ui.noticeEl;
    this.joinInFlight = true;
    this.lastJoinAttempt = Date.now();
    try {
      if (!(await this.ensureOnline(notice))) return false;
      const roomRef = this.pvpRoomRef(lobbyId, roomId);
      await get(roomRef).catch(() => {});   // nạp cache để transaction không bị abort vì dữ liệu cục bộ rỗng
      const result = await runTransaction(roomRef, (room) => {
        if (!room) return undefined;                        // phòng đã bị xóa
        if (this.pvpView !== 'room' || this.pvp?.roomId !== roomId) return undefined; // đã rời phòng
        if (room.status === 'playing') return undefined;     // đang có ván đấu
        if (room.status === 'finished') {                    // dùng lại phòng cho ván mới
          room.players = null; room.turn = 'red'; room.lastMove = null;
          room.chat = null; room.winner = null; room.startedAt = null; room.waiting = null;
        }
        const seats = roomSeats(room);
        let side = seats.red && seats.red.clientId === this.clientId ? 'red'
          : seats.black && seats.black.clientId === this.clientId ? 'black' : null;
        if (!side) side = ['red', 'black'].find((s) => !seats[s] || seats[s].online === false) || null;
        if (!side) return undefined;                         // phòng đã đủ 2 kỳ thủ trực tuyến
        const players = { ...(room.players || {}) };
        players[side] = { id: this.playerId, clientId: this.clientId, name: this.playerName, online: true, at: Date.now() };
        room.players = players;
        room.waiting = null;
        room.status = players.red && players.black ? 'ready' : 'waiting';
        return room;
      });
      if (!result.committed) {
        const current = result.snapshot?.val();
        if (!current) notice.textContent = 'Phòng không còn tồn tại.';
        else if (current.status === 'playing') notice.textContent = 'Phòng đang có ván đấu. Hãy chọn phòng khác.';
        else notice.textContent = 'Phòng đã đủ 2 kỳ thủ. Hãy chọn phòng khác hoặc chờ ván kết thúc.';
        return false;
      }
      const room = result.snapshot?.val() || {};
      const side = this.seatOf(room);
      if (!side) return false;
      if (this.mySeat && this.mySeat !== side) {
        await onDisconnect(child(roomRef, `players/${this.mySeat}/online`)).cancel().catch(() => {});
      }
      this.mySeat = side;
      notice.textContent = '';
      // Mất mạng / đóng tab => đánh dấu ghế của mình offline để người khác nhận lại được ghế.
      onDisconnect(child(roomRef, `players/${side}/online`)).set(false).catch(() => {});
      return true;
    } catch (error) {
      notice.textContent = this.pvpErrorText(error);
      return false;
    } finally {
      this.joinInFlight = false;
    }
  }

  // "Bắt đầu đấu": đủ 2 kỳ thủ trực tuyến thì chuyển phòng sang 'playing'.
  // Ai bấm trước cũng được; bên kia nhận qua onValue và tự vào bàn cờ.
  async startMatch() {
    const ui = this.pvpUI; if (!ui || !this.pvp?.roomId) return;
    const { lobbyId, roomId } = this.pvp;
    const notice = ui.noticeEl;
    if (!(await this.ensureOnline(notice))) return;
    notice.textContent = 'Đang bắt đầu ván đấu...';
    try {
      const roomRef = this.pvpRoomRef(lobbyId, roomId);
      await get(roomRef).catch(() => {});
      const result = await runTransaction(roomRef, (room) => {
        if (!room || room.status === 'playing') return undefined;
        if (this.pvpView !== 'room' || this.pvp?.roomId !== roomId) return undefined; // đã rời phòng
        const seats = roomSeats(room);
        if (!seats.red || !seats.black) return undefined;
        if (seats.red.online === false || seats.black.online === false) return undefined;
        room.status = 'playing';
        room.turn = 'red';
        room.lastMove = null;
        room.winner = null;
        room.startedAt = Date.now();
        room.waiting = null;
        return room;
      });
      notice.textContent = result.committed ? ''
        : 'Chưa thể bắt đầu: cần đủ 2 kỳ thủ đang trực tuyến trong phòng.';
    } catch (error) {
      notice.textContent = this.pvpErrorText(error);
    }
  }

  // Nút "Tìm đối thủ" (khi đã bấm "Hủy tìm" trước đó): xin lại ghế trống trong phòng.
  async searchOpponent() {
    const ui = this.pvpUI; if (!ui || !this.match) return;
    this.pvpWantSeat = true;
    this.lastJoinAttempt = 0;
    ui.noticeEl.textContent = 'Đang tìm đối thủ...';
    const joined = await this.joinRoomSeat();
    if (joined) ui.noticeEl.textContent = '';
  }

  // Hủy tìm: rời ghế của mình nhưng vẫn ở trong phòng (không đụng ghế người khác).
  async cancelSearch() {
    const ui = this.pvpUI; if (!ui || !this.pvp?.roomId) return;
    this.pvpWantSeat = false;
    await this.leaveRoomSeat(this.pvp.lobbyId, this.pvp.roomId);
    this.mySeat = null;
    ui.noticeEl.textContent = 'Đã hủy tìm đối thủ. Bấm "Tìm đối thủ" để vào ghế lại.';
    if (this.roomData) this.renderRoomStatus(this.roomData);
    else this.renderRoomActions(null);
  }

  // Rời ghế của mình (giữ nguyên ghế người khác) bằng transaction để tránh ghi đè.
  async leaveRoomSeat(lobbyId, roomId) {
    if (!database || !lobbyId || !roomId) return;
    const roomRef = this.pvpRoomRef(lobbyId, roomId);
    try {
      await get(roomRef).catch(() => {});
      await runTransaction(roomRef, (room) => {
        if (!room) return undefined;
        const seats = roomSeats(room);
        const players = { ...(room.players || {}) };
        let removed = false;
        for (const side of ['red', 'black']) {
          if (seats[side] && seats[side].clientId === this.clientId) { players[side] = null; removed = true; }
        }
        if (!removed) return undefined;
        const red = players.red || null, black = players.black || null;
        room.players = (red || black) ? { red, black } : null;
        if (roomStatus(room.status) !== 'finished') room.status = (red && black) ? 'ready' : 'waiting';
        room.waiting = null;
        return room;
      });
      if (this.mySeat) await onDisconnect(child(roomRef, `players/${this.mySeat}/online`)).cancel().catch(() => {});
    } catch {}
  }

  // Chỉ xóa phòng khi phòng trống (chưa có ván), không còn ghế nào và mình là người tạo phòng.
  async removeRoomIfEmpty(lobbyId, roomId) {
    try {
      await runTransaction(this.pvpRoomRef(lobbyId, roomId), (room) => {
        if (!room) return undefined;
        if (room.status === 'playing') return undefined;
        const seats = roomSeats(room);
        if (seats.red || seats.black) return undefined;
        if (room.waiting?.id) return undefined;
        if (room.createdBy !== this.playerId) return undefined;
        return null;
      });
    } catch {}
  }

  async leaveRoomView() {
    const { lobbyId, lobbyName } = this.pvp || {};
    this.pvpWantSeat = false;
    if (this.match && !this.match.started) await this.leaveOnlineMatch();
    if (lobbyId) this.showRoomList(lobbyId, lobbyName); else this.showLobbyList();
  }

  // ---------- Chat với đối thủ (dùng chung node chat của phòng) ----------
  myChatName() {
    return this.playerName || 'Kỳ Thủ';
  }

  // 1 tin nhắn là của mình hay không: ưu tiên clientId (vì 2 tab cùng trình duyệt dùng chung uid).
  isMyMessage(message) {
    if (!message) return false;
    if (message.clientId) return message.clientId === this.clientId;
    return message.playerId === this.playerId;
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
      this.appendChatMessage(containerId, message, this.isMyMessage(message)));
  }

  // Nhận tin nhắn mới của phòng (của đối thủ hoặc của chính mình) và hiển thị ở cả 2 khung chat.
  onChatMessage(message) {
    if (!message || typeof message.text !== 'string') return;
    const mine = this.isMyMessage(message);
    // 'side-chat-log' là khung chat trong bảng điều khiển bên phải (layout desktop).
    ['chat-log', 'pvp-chat-log', 'side-chat-log'].forEach((id) => this.appendChatMessage(id, message, mine));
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
    const side = this.seatOf(room);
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
    this.renderChatLog('side-chat-log', room.chat);
    this.renderMoveList();
    // Ván đã bắt đầu: đã có phiên trong ván nên không cần khung phòng chờ nữa.
    this.mySeat = side;
    this.pvpUI = null;
    // Báo offline cho đối thủ biết nếu rớt mạng / đóng tab giữa ván.
    onDisconnect(child(this.roomRef(), `players/${side}/online`)).set(false).catch(() => {});
  }

  listenToMoves() {
    const unsubscribe = onValue(child(this.roomRef(), 'lastMove'), (snapshot) => {
      const move = snapshot.val();
      if (!move?.moveId || move.moveId === this.processedMoveId || this.isMyMessage(move) || this.over) return;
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
      ['chat-log', 'side-chat-log'].forEach((id) => this.appendChatMessage(id, { text: message }, true));
      return;
    }
    try {
      await set(push(child(this.roomRef(), 'chat')), {
        playerId: this.playerId,
        clientId: this.clientId,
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
    // Chốt an toàn: nếu máy chủ không phản hồi (mất mạng) thì mở khoá click sau 8 giây.
    clearTimeout(this._syncTimer);
    this._syncTimer = setTimeout(() => {
      if (this.thinking) { this.thinking = false; this.bubble('bubble-me', 'Máy chủ phản hồi chậm — bạn bấm lại nhé.'); }
    }, 8000);
    try {
      const result = await runTransaction(this.roomRef(roomId), (room) => {
        const side = color === RED ? 'red' : 'black';
        if (!room || room.status !== 'playing' || room.turn !== side) return;
        if (room.players?.[side]?.clientId !== this.clientId) return;
        room.turn = side === 'red' ? 'black' : 'red';
        room.lastMove = {
          moveId, playerId: this.playerId, clientId: this.clientId, from, to,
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
    } finally {
      clearTimeout(this._syncTimer);
    }
  }

  async leaveOnlineMatch() {
    if (!database) { this.resetOnlineMatch(); return; }
    const lobbyId = this.match?.lobbyId || this.pvp?.lobbyId;
    const roomId = this.match?.roomId || this.pvp?.roomId;
    if (!lobbyId || !roomId) { this.resetOnlineMatch(); return; }
    try {
      if (this.match?.started && this.roomData?.status === 'playing') {
        const winner = this.match.color === RED ? 'black' : 'red';
        const side = this.mySeat || (this.match.color === RED ? 'red' : 'black');
        await update(this.pvpRoomRef(lobbyId, roomId), {
          status: 'finished',
          winner,
          [`players/${side}/online`]: false,   // nhả ghế để phòng có thể dùng lại cho ván mới
        });
      } else {
        // Chưa vào ván (hoặc ván đã kết thúc): rời ghế của mình, xóa phòng nếu trống và do mình tạo.
        await this.leaveRoomSeat(lobbyId, roomId);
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
    this.mySeat = null;
    this.pvpWantSeat = false;
    this.joinInFlight = false;
    this.pvpUI = null;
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
    this.renderMoveList();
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
    this.renderSidePanel();
  }

  onTap(ev) {
    // Không im lặng bỏ qua nữa: nói rõ vì sao click chưa có tác dụng.
    if (this.over) { this.bubble('bubble-me', 'Ván đã kết thúc — bấm "Ván mới" để chơi lại.'); return; }
    if (this.thinking) {
      this.bubble('bubble-me', this.match ? 'Đang đồng bộ nước đi...' : 'Máy đang suy nghĩ...');
      return;
    }
    if (this.engine.turn !== this.playerColor) { this.bubble('bubble-me', 'Chưa tới lượt của bạn.'); return; }
    $('chat-panel').hidden = true; $('emoji-panel').hidden = true;
    // Đổi toạ độ màn hình -> toạ độ bàn cờ bằng getScreenCTM() (không dùng createSVGPoint,
    // tránh lỗi ở một số trình duyệt khiến click "chết" im lặng).
    const ctm = this.svg.getScreenCTM();
    if (!ctm || !ctm.a || !ctm.d) return;
    const x = (ev.clientX - ctm.e) / ctm.a;
    const y = (ev.clientY - ctm.f) / ctm.d;
    let c = Math.round((x - MX) / CELL), r = Math.round((y - MY) / CELL);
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
    this.thinking = false;      // có nước đi mới => không còn "đang chờ" nữa (tránh kẹt khoá click)
    this.last = rec;
    this.turnTime = TURN_LIMIT;
    this.renderMoveList();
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

window.addEventListener('DOMContentLoaded', () => {
  applyDeviceAttributes();
  window.app = new App();
  // Giữ layout đúng khi đổi kích thước / xoay iPad (không bị kẹt ở layout cũ).
  let rafId = 0;
  const scheduleLayoutSync = () => {
    cancelAnimationFrame(rafId);
    rafId = requestAnimationFrame(() => {
      applyDeviceAttributes();
      window.app?.syncLayout();
    });
  };
  window.addEventListener('resize', scheduleLayoutSync);
  window.addEventListener('orientationchange', scheduleLayoutSync);
  if (TouchQuery.addEventListener) TouchQuery.addEventListener('change', scheduleLayoutSync);
  if (HoverQuery.addEventListener) HoverQuery.addEventListener('change', scheduleLayoutSync);
});
document.addEventListener('gesturestart', (e) => e.preventDefault());
document.addEventListener('dblclick', (e) => e.preventDefault());
// Dễ kiểm tra trên GitHub Pages: mở Console phải thấy đúng phiên bản này.
console.info(`[Cờ Tướng] app.js v${APP_VERSION} đã tải`);
