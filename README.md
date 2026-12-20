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
    status: "waiting" | "playing" | "finished"
    waiting: { id, name, at }               # người đang bấm "Tìm đối thủ"
    players: { red: { id, name, online }, black: { id, name, online } }
    turn, lastMove, chat, winner, startedAt
```

* `pvp_lobbies` — danh sách **Khu vực (Sảnh)**. Lần đầu mở, game tự tạo sẵn `Miền Bắc`, `Miền Trung`, `Miền Nam` (id `mien-bac`, `mien-trung`, `mien-nam`) nếu node còn trống. Người chơi cũng có thể tự tạo khu vực mới.
* `pvp_lobbies/{lobbyId}/rooms` — danh sách **Phòng đấu** trong khu vực (tên tùy chọn, ví dụ "Phòng Đông Tà").
* Nút **Tìm đối thủ** chạy 1 `runTransaction()` atomic trên toàn node phòng:
  * nếu `waiting.id` tồn tại và **khác** `playerId` của mình → ghép cặp: người đang chờ vào ghế `red`, người vừa bấm vào ghế `black`, `status = "playing"`, xoá `waiting` (chỉ 1 client commit được, không bao giờ tự ghép với chính mình);
  * nếu chưa có ai khác đang chờ → ghi mình vào `waiting` và hiển thị thông báo chờ + nút **Hủy tìm** / **Rời phòng**.
* `onDisconnect()`: khi đang chờ → `remove()` node `waiting`; khi vào ván → `set(false)` cho `players/{side}/online` để đối thủ biết mình đã thoát.
* **Chat với đối thủ**: dùng chung node `rooms/{roomId}/chat` (`push` tự do + tin nhắn nhanh + emoji). Chat hoạt động **ngay trong phòng chờ** (trước khi ghép cặp — khung chat trong modal phòng) và **tiếp tục trong ván** (nút 💬 ở thanh dưới: lịch sử tin nhắn + ô nhập + nút Gửi + tin nhắn nhanh; tin của đối thủ còn hiện bong bóng trên bàn cờ). Lịch sử chat được giữ khi ghép cặp và chỉ bị dọn khi phòng `finished` được tái sử dụng cho ván mới.

### Test nhanh với 2 tab

1. Nhấp đúp `chay_co_tuong.cmd` để mở `http://localhost:8080/`.
2. Tab 1 (cửa sổ thường): **Đấu Đối Kháng** → chọn khu vực **Miền Bắc** → tạo phòng mới (vd: "Phòng Đông Tà") → bấm **Tìm đối thủ** → thấy thông báo *"Hiện chưa có đối thủ nào trong phòng, đang chờ người chơi khác..."*.
3. Tab 2 (cửa sổ ẩn danh — Ctrl+Shift+N): **Đấu Đối Kháng** → **Miền Bắc** → chọn đúng phòng vừa tạo → bấm **Tìm đối thủ**.
4. Hai tab tự ghép cặp: tab 1 cầm Đỏ (quân dưới), tab 2 cầm Đen (bàn cờ tự lật, quân dưới là quân Đen) và ván cờ bắt đầu ngay; thử đi một nước ở tab 1 để thấy tab 2 cập nhật.
5. Đóng tab khi đang chờ để kiểm tra `onDisconnect` xóa trạng thái chờ (phòng trở lại "Phòng trống").

These prototype rules allow any signed-in (including anonymous) client to modify room data. Add stricter validation/authorization rules before using this for a public or competitive service.
