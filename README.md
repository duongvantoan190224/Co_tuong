# Co_tuong
Game cờ tướng

## PvP Online setup

PvP uses Firebase Realtime Database and anonymous Firebase Authentication. Before deploying to GitHub Pages:

1. Create a Firebase web app and a Realtime Database, then paste its web configuration into `firebaseConfig` at the top of `js/app.js`.
2. In Firebase Authentication, enable the **Anonymous** sign-in provider.
3. Configure Realtime Database rules so authenticated clients can read/write the PvP node. The flow **Khu vực (Sảnh) → Phòng đấu → Ghép đối thủ** reads and writes under `pvp_lobbies`, so that node must be allowed (node `rooms` is kept for the old room-code flow / legacy data):

   ```json
   {
     "rules": {
       "rooms": {
         ".read": "auth != null",
         ".indexOn": ["status"],
         "$roomId": {
           ".write": "auth != null"
         }
       },
       "pvp_lobbies": {
         ".read": "auth != null",
         ".write": "auth != null"
       }
     }
   }
   ```

   > If the rules above are not applied, the game shows *"Firebase từ chối quyền truy cập node "pvp_lobbies""*.
   > The root path is the `PVP_ROOT` constant at the top of `js/app.js` (default `pvp_lobbies`).

### Database structure (PvP)

```
pvp_lobbies/{lobbyId}
  name, createdBy, createdAt
  rooms/{roomId}
    name, createdBy, createdAt
    status: "waiting" | "ready" | "playing" | "finished"
    players: {
      red:   { id, clientId, name, online, at },   # id = Firebase uid (dùng chung giữa các tab cùng trình duyệt)
      black: { id, clientId, name, online, at },   # clientId = định danh TAB/phiên (sinh mới mỗi lần tải trang)
    } | null
    turn, lastMove, chat, winner, startedAt
```

* `pvp_lobbies` — danh sách **Khu vực (Sảnh)**. Lần đầu mở, game tự tạo sẵn `Miền Bắc`, `Miền Trung`, `Miền Nam` (id `mien-bac`, `mien-trung`, `mien-nam`) nếu node còn trống. Người chơi cũng có thể tự tạo khu vực mới.
* `pvp_lobbies/{lobbyId}/rooms` — danh sách **Phòng đấu** trong khu vực (tên tùy chọn, ví dụ "Phòng Đông Tà").
* **Vào phòng = tự nhận ghế.** `showRoomView()` gọi `joinRoomSeat()` chạy 1 `runTransaction()` atomic trên node phòng:
  * nếu mình đã có ghế → cập nhật `online/name`;
  * nếu chưa có → nhận ghế trống (`red` trước, rồi `black`); ghế của người đã `online: false` (đóng tab / mất mạng) được phép nhận lại;
  * 1 ghế → `status = "waiting"`, đủ 2 ghế → `status = "ready"`;
  * phòng đang `playing` hoặc đã đủ 2 kỳ thủ trực tuyến → không vào được (chỉ xem).
* **Ghép cặp dùng `clientId`, không dùng uid.** Firebase Auth ẩn danh lưu phiên trong IndexedDB nên 2 tab trên cùng một trình duyệt có **cùng `uid`**; nếu so theo `uid` thì 2 tab sẽ không bao giờ ghép được với nhau (đây là lỗi cũ). `clientId` sinh mới mỗi lần tải trang nên 2 tab luôn khác nhau.
* Đủ 2 kỳ thủ: bảng ghế **Đỏ – Đen** hiện tên + avatar + trạng thái trực tuyến và số lượng `2/2` (trong phòng và trong danh sách phòng), nút chính đổi thành **Bắt đầu đấu**. Ai bấm trước cũng được: `startMatch()` chuyển `status = "playing"` bằng transaction, bên kia nhận qua `onValue` và **tự vào bàn cờ** (người vào ghế `red` cầm Đỏ, `black` cầm Đen và bàn cờ tự lật).
* **Hủy tìm** → `cancelSearch()` chỉ xoá ghế của mình (không đụng ghế người khác) và giữ nguyên màn hình phòng; **Tìm đối thủ** → xin lại ghế trống. **Rời phòng** / **Đóng** → xoá ghế + xoá phòng nếu phòng trống và mình là người tạo.
* `onDisconnect()`: `players/{side}/online = false` để người khác biết mình đã thoát và có thể nhận lại ghế đó.
* **Chat với đối thủ**: dùng chung node `rooms/{roomId}/chat` (`push` tự do + tin nhắn nhanh + emoji). Chat hoạt động **ngay trong phòng chờ** (khung chat trong modal phòng) và **tiếp tục trong ván** (nút 💬 ở thanh dưới; tin của đối thủ còn hiện bong bóng trên bàn cờ). Tin nhắn chỉ ghi vào nhánh `chat`, không ảnh hưởng `players`/`status`.

### Cache trình duyệt / GitHub Pages

`index.html` nạp `js/app.js?v=17` (và `css/style.css?v=17`); các import nội bộ cũng có `?v=17` (xem `APP_VERSION` ở đầu `js/app.js`). Mỗi lần sửa JS/CSS hãy **tăng số `?v=`** để GitHub Pages và trình duyệt không phục vụ file cũ (Pages cache ~10 phút).

Cách kiểm tra nhanh bản đang chạy: mở DevTools → Console phải thấy `[Cờ Tướng] app.js v17 đã tải`; hoặc tab Network → `app.js?v=17` trả về `200`/`304` với nội dung mới. Nếu vẫn thấy bản cũ: Ctrl+F5 (hoặc Ctrl+Shift+R), hoặc cửa sổ ẩn danh.

### Giao diện responsive (điện thoại / tablet / laptop)

Toàn bộ CSS gốc (đầu file `css/style.css`) **giữ nguyên cho điện thoại**; phần bổ sung nằm ở cuối file, chỉ áp dụng theo `html[data-device="..."]`:

| Thiết bị | Điều kiện | Đặc điểm |
|---|---|---|
| `phone` | `< 768px` | Nguyên giao diện iPhone hiện tại (không đổi pixel nào) |
| `tablet` | `768px – 1199px` (và tablet cảm ứng màn hình lớn, vd iPad ngang) | `.game` mở rộng `100vw` (bỏ giới hạn tỷ lệ 9/16), thẻ chế độ & HUD lớn hơn, bàn cờ to hơn, modal `.lobby-modal-card` rộng `min(720px, 92vw)`, chữ/nút dễ chạm (`btn` 17px, padding 14px); phòng đấu (`#lobby-modal-content[data-view="room"]`) chia **2 cột**: bảng ghế Đỏ–Đen (trái) và khung chat (phải) |
| `desktop` | `>= 1200px` và có chuột (`hover: hover`) | **Bố cục ngang**: `#game-screen` dùng CSS Grid `hudtop/hudbot/board` (cột trái) + `side` (cột phải 320–380px); modal rộng `min(1040px, 86vw)`, `.modal-card` khác `min(460px, 90vw)` |

**Bảng điều khiển bên phải (`#side-panel`, chỉ hiện ở desktop)** gồm: Kỳ thủ (Đỏ/Đen + "Đang đi / Chờ lượt"), Trạng thái ván, **Lịch sử nước đi** (`#move-list`, ô cờ dạng `a1..i10`), Trò chuyện (`#side-chat-log` + ô nhập) và nút Ván mới / Xin thua / Về sảnh.

**Cơ chế nhận diện** (`js/app.js`): `detectDevice()` + `applyDeviceAttributes()` đặt `html[data-device]` và `html[data-orientation="portrait|landscape"]`; có lắng nghe `resize`, `orientationchange` và `matchMedia('(pointer: coarse)')/(hover: hover)` (debounce bằng `requestAnimationFrame`) → gọi `app.syncLayout()` để vẽ lại lịch sử nước đi / bảng điều khiển, nên xoay iPad không bị kẹt layout.

**Kiểm tra nhanh 3 kích thước**: mở DevTools → **Ctrl+Shift+M** (Device toolbar) rồi nhập kích thước:
1. `390 x 844` (iPhone) → Console: `document.documentElement.dataset.device` = `phone`; giao diện giống hệt bản cũ.
2. `820 x 1180` (iPad dọc) hoặc `1024 x 768` (iPad ngang) → `tablet`; vào **Đấu Đối Kháng** để xem modal/phòng đấu rộng, 2 cột.
3. `1440 x 900` (laptop) → `desktop`; vào **Đấu Với Boss** → bàn cờ lớn bên trái + bảng điều khiển bên phải (lịch sử nước đi tự cập nhật khi đi quân).

### Test nhanh với 2 tab

1. Nhấp đúp `chay_co_tuong.cmd` để mở `http://localhost:8080/` (hoặc dùng bản GitHub Pages).
2. Tab 1 (cửa sổ thường): **Đấu Đối Kháng** → chọn khu vực **Miền Bắc** → tạo phòng mới (vd: "Phòng Đông Tà"). Vào phòng là tự nhận ghế Đỏ: bảng ghế hiện `1/2 kỳ thủ • Bạn đang chờ đối thủ thứ 2 vào phòng...`, nút chính là **Hủy tìm**.
3. Tab 2 (cửa sổ ẩn danh — Ctrl+Shift+N, hoặc thiết bị khác): **Đấu Đối Kháng** → **Miền Bắc** → chọn đúng phòng vừa tạo. Tab 2 tự nhận ghế Đen → cả 2 tab hiện `2/2 kỳ thủ` + nút **Bắt đầu đấu**.
4. Bấm **Bắt đầu đấu** ở một trong hai tab: cả 2 tab vào bàn cờ (tab 1 cầm Đỏ, tab 2 cầm Đen — bàn cờ tự lật); thử đi một nước ở tab 1 để thấy tab 2 cập nhật.
5. Đóng tab khi đang chờ để kiểm tra `onDisconnect`: ghế chuyển "Ngoại tuyến" và người mới vào được nhận lại ghế đó.

These prototype rules allow any signed-in (including anonymous) client to modify room data. Add stricter validation/authorization rules before using this for a public or competitive service.
