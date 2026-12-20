# Ping Log Checker

Ứng dụng đọc, phân tích, lọc khoảng ngày/giờ và lọc sự kiện cho log ping định dạng Windows. Hỗ trợ cả hai định dạng timestamp:

- `DD-MMM-YY HH:mm:ss.cc - ...` (ví dụ `18-Dec-26 14:51:46.77 - Reply from ...`)
- `DD/MM/YYYY H:mm:ss,cc - ...` — định dạng ngày giờ Việt Nam của Windows (`%date% %time%` trong batch), giờ có thể 1 chữ số và phần thập phân giây dùng dấu phẩy (ví dụ `19/12/2026  9:18:05,06 - Reply from ...`)

## Giao diện & phím tắt

Giao diện chia 3 tab — **Tổng quan** (thống kê + biểu đồ), **Sự cố** (danh sách đợt lỗi/gián đoạn), **Chi tiết log** (bảng dòng) — mỗi tab đều có nút **← Trở về** để quay lại tab trước. Phím tắt: `1`/`2`/`3` chuyển tab, `Alt+←` trở về, `/` nhảy tới ô tìm kiếm, `Enter` xác nhận tìm kiếm, `Esc` bỏ chọn sự kiện. Nhấn một sự cố sẽ tự chuyển sang tab Tổng quan để xem biểu đồ phóng to; tìm kiếm có nội dung sẽ tự chuyển sang tab Chi tiết log để xem kết quả.

## Tính năng chính

- **Đọc log nhanh (hỗ trợ file lớn & gộp nhiều file)**: Kéo thả hoặc chọn một hoặc nhiều file `.txt`/`.log`, tự động nhận diện:
  - `Reply from ...: bytes=... time=...ms TTL=...` (bao gồm cả `time<1ms`)
  - `General failure.`
  - `Request timed out.`
  - `Destination host/net unreachable`, `TTL expired in transit`, v.v.
- **Lọc theo khoảng ngày & giờ chính xác tới giây**:
  - Chọn `Từ ngày / Từ giờ` và `Đến ngày / Đến giờ`
  - Chọn nhanh (`Toàn bộ`, `15 phút cuối`, `1 giờ cuối`, `6 giờ cuối`, `24 giờ cuối`) và theo từng ngày có trong log
  - Kéo chuột ngang trực tiếp trên biểu đồ để phóng to khoảng thời gian bất kỳ
- **Lọc sự kiện linh hoạt**:
  - Bật/tắt từng loại sự kiện (`Reply`, `General failure`, `Request timed out`, `Unreachable`, `Khác`) kèm số lượng theo khoảng thời gian
  - Lọc theo ngưỡng độ trễ (`Từ ms – Đến ms`) để tìm các gói bị lag cao
  - Tìm kiếm theo IP, nội dung, `#dòng` hoặc biểu thức `/regex/` — gõ xong bấm nút **Tìm** hoặc nhấn **Enter** để xác nhận (nút sáng lên khi có nội dung chưa xác nhận)
  - **Trỏ chọn sự kiện**: nhấn vào một điểm trên biểu đồ, một sự cố trong danh sách, hoặc một dòng trong bảng để chọn sự kiện đó — biểu đồ đánh dấu vị trí, bảng nhảy tới đúng dòng và làm nổi bật, thanh "Đã chọn" hiện chi tiết (bấm **Bỏ chọn** hoặc phím **Esc** để huỷ)
  - Chế độ **Chỉ điểm chuyển trạng thái** để xem nhanh các mốc bắt đầu lỗi và lúc hồi phục
- **Phát hiện sự cố & gián đoạn ghi log**:
  - Tự động gom nhóm các đợt lỗi liên tiếp (`General failure`, `Request timed out`) và các khoảng trống mất log (logging gap)
  - Nhấn vào bất kỳ sự cố nào để chọn sự cố đó và phóng to ngay khoảng thời gian của nó
- **Xuất dữ liệu**: Xuất các dòng đang lọc ra `.txt` hoặc `.csv` (mở trực tiếp trong Excel).

## Cách chạy

### Cách 1: Chạy trực tiếp file `.exe` (Độc lập, không cần Node.js)
- Nhấp đúp `PingLogChecker.exe` để mở cửa sổ ứng dụng.
- Hoặc **kéo trực tiếp file log thả lên `PingLogChecker.exe`** (hoặc chạy `PingLogChecker.exe "C:\duong\dan\ping_test_router.txt"`) để nạp sẵn file đó khi mở (hỗ trợ nút `↻ Tải lại` nếu file log vẫn đang ghi tiếp).
- File `PingLogChecker.exe` đã đóng gói sẵn toàn bộ giao diện bên trong nên bạn có thể chép sang bất kỳ thư mục hoặc máy Windows nào khác để dùng.

### Cách 2: Dùng launcher trên Windows
- Nhấp đúp `start.bat` để khởi chạy và mở trình duyệt tự động.
- Hoặc **kéo trực tiếp file log thả lên `start.bat`** để mở ngay file đó trong ứng dụng.

### Cách 3: Chạy bằng Node.js
```bash
npm start
# Hoặc nạp sẵn 1 file log khi mở:
node server.js --open "C:\duong\dan\ping_test_router.txt"
```

### Cách 4: Mở trực tiếp không cần server
- Mở file `public/index.html` trực tiếp bằng Chrome / Edge rồi kéo thả file log vào cửa sổ trình duyệt.

## Build lại file `.exe` (khi chỉnh sửa code)

```bash
npm run build:exe
```

## Chạy kiểm thử

```bash
npm test
```
