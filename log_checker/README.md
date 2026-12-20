# Log Checker

Ứng dụng đọc, lọc và phân tích file log đa định dạng (giao diện theme đen), phát triển từ Ping Log Checker — tên file thực thi vẫn là `PingLogChecker.exe`. Định dạng được tự nhận diện theo từng dòng, nên một file trộn nhiều định dạng vẫn đọc được:

| Định dạng | Ví dụ |
|---|---|
| Ping Windows | `19/12/2026  9:18:05,06 - Reply from 172.17.50.213: bytes=32 time<1ms TTL=128` |
| JSON Lines | `{"time":"2026-12-20T15:04:05Z","level":"error","msg":"db timeout","service":"api"}` (level số kiểu pino 10–60 cũng được) |
| logfmt | `level=error ts=1797750000 msg="disk full" app=worker` |
| Syslog RFC3164 | `Dec 20 15:04:05 myhost sshd[123]: Accepted password` |
| Syslog RFC5424 | `<131>1 2026-12-20T15:04:05Z myhost myapp 123 ID1 - connection failed` (severity lấy từ PRI) |
| Apache/Nginx access | `10.0.0.1 - vy [20/Dec/2026:15:04:05 +0700] "GET / HTTP/1.1" 503 1234` (5xx=error, 4xx=warning) |
| Apache error | `[Sun Dec 20 15:04:05.123456 2026] [error] [client 1.2.3.4] file not found` |
| Log4j / generic | `2026-12-20 15:04:05,123 INFO [main] com.example.App - started` |
| Timestamp khác | ISO 8601, `YYYY-MM-DD HH:mm:ss`, `DD/MM/YYYY`, `DD-MM-YYYY`, `MM/DD/YYYY` (chỉ khi không mơ hồ), epoch giây/ms, giờ thuần `HH:mm:ss` |
| Severity thuần | `ERROR disk full`, `[WARN] low memory` (không cần timestamp) |

Loại sự kiện: `Fatal`, `Error`, `Warning`, `Info`, `Debug` cho log thường; `Reply`, `General failure`, `Timed out`, `Unreachable` cho log ping. Chip lọc loại sự kiện được tạo động theo đúng các loại có trong file. Dòng stack trace (không timestamp, không severity) được gộp vào sự kiện gốc phía trên thay vì bị loại; dòng severity không timestamp kế thừa thời gian của sự kiện trước. Hỗ trợ file `.log .txt .json .jsonl .ndjson .csv .out`, mã hoá UTF-8 và UTF-16 (nhận diện BOM). Định dạng đã nhận diện hiện ở thanh trên cùng.

## Giao diện & phím tắt

Giao diện chia 3 tab — **Tổng quan** (thống kê + biểu đồ), **Sự cố** (danh sách đợt lỗi/gián đoạn), **Chi tiết log** (bảng dòng) — mỗi tab đều có nút **← Trở về** để quay lại tab trước. Phím tắt: `1`/`2`/`3` chuyển tab, `Alt+←` trở về, `/` nhảy tới ô tìm kiếm, `Enter` xác nhận tìm kiếm, `F3`/`Shift+F3` (hoặc `Ctrl+G`) nhảy kết quả tiếp/trước, `B` bookmark sự kiện đã chọn, `Esc` đóng khung chọn thời gian / bỏ chọn sự kiện. Trên biểu đồ: **kéo chuột qua phải để phóng to** khoảng đã chọn, **kéo chuột qua trái để thu nhỏ** (kéo càng xa thu nhỏ càng nhiều, vùng kéo trái hiện màu vàng kèm hệ số ×). Nhấn một sự cố sẽ tự chuyển sang tab Tổng quan để xem biểu đồ phóng to; tìm kiếm có nội dung sẽ tự chuyển sang tab Chi tiết log để xem kết quả.

## Tính năng chính

- **Đọc log nhanh (hỗ trợ file lớn & gộp nhiều file)**: Kéo thả hoặc chọn một hoặc nhiều file, tự động nhận diện định dạng và severity từng dòng; với log ping còn nhận diện:
  - `Reply from ...: bytes=... time=...ms TTL=...` (bao gồm cả `time<1ms`)
  - `General failure.`
  - `Request timed out.`
  - `Destination host/net unreachable`, `TTL expired in transit`, v.v.
- **Lọc theo khoảng ngày & giờ chính xác tới giây**:
  - Khung chọn thời gian kiểu Grafana: một ô gọn hiện khoảng đang xem (kèm nhãn chọn nhanh nếu đang dùng), bấm vào mở bảng chọn gồm **Chọn nhanh** (`Toàn bộ`, `15 phút cuối`, `1 giờ cuối`, `6 giờ cuối`, `24 giờ cuối` — bấm là áp dụng ngay), **Dùng gần đây** (5 khoảng tuyệt đối (giờ nhập dạng 24h `HH:MM:SS`, gõ số tự chèn dấu hai chấm) gần nhất, lưu trong trình duyệt) và **Khoảng tuyệt đối** (`Từ`/`Đến` chính xác tới giây). Chọn theo từng ngày có trong log vẫn ở ngoài khung
  - Kéo chuột **qua phải** trên biểu đồ để phóng to khoảng thời gian bất kỳ, kéo **qua trái** để thu nhỏ tỉ lệ theo khoảng cách kéo (kéo nửa biểu đồ = khoảng ×1.5, kéo hết chiều ngang = ×2; thu nhỏ tới mức khoảng trước đó thì khôi phục đúng khoảng cũ). Nút **Zoom out** thu nhỏ từng bước theo lịch sử phóng to, **Xem toàn bộ** về hết dữ liệu
  - Sửa ô Từ/Đến rồi bấm **Áp dụng** (hoặc Enter) mới có hiệu lực, **Huỷ**/bấm ra ngoài/`Esc` bỏ thay đổi chưa áp dụng. Dòng "Dữ liệu hiện có" cho biết thời gian bắt đầu/kết thúc của log; chọn vượt khoảng đó hiện cảnh báo kèm nút **Cắt về dữ liệu thật** (khi áp dụng cũng tự cắt và báo lại), chọn Từ sau Đến thì có nút **Đảo Từ/Đến**
- **Lọc sự kiện linh hoạt**:
  - Bật/tắt từng loại sự kiện có trong file (chip tạo động: `Fatal`/`Error`/`Warning`/`Info`/`Debug`/`Reply`...) kèm số lượng theo khoảng thời gian; lọc thêm theo host/nguồn (logger, app, service)
  - Lọc theo ngưỡng độ trễ (`Từ ms – Đến ms`) để tìm các gói bị lag cao
  - Tìm kiếm theo nội dung, `#dòng` hoặc biểu thức `/regex/`; nhiều từ là AND, từ có dấu `-` phía trước là loại trừ (ví dụ `error -healthcheck`). Gõ xong bấm nút **Tìm** hoặc nhấn **Enter** để xác nhận, nút ↑/↓ hoặc `F3` nhảy giữa các kết quả
  - **Trỏ chọn sự kiện**: nhấn vào một điểm trên biểu đồ, một sự cố trong danh sách, hoặc một dòng trong bảng để chọn sự kiện đó — biểu đồ đánh dấu vị trí, bảng nhảy tới đúng dòng và làm nổi bật, thanh "Đã chọn" hiện chi tiết (bấm **Bỏ chọn** hoặc phím **Esc** để huỷ)
  - Chế độ **Chỉ điểm chuyển trạng thái** để xem nhanh các mốc bắt đầu lỗi và lúc hồi phục
  - **Bookmark**: chọn sự kiện rồi bấm nút **★ Bookmark** hoặc phím `B`; dòng đã đánh dấu hiện ★, bật **★ Chỉ bookmark** để lọc riêng. Bookmark được lưu trong trình duyệt theo tên file + số dòng
- **Phát hiện sự cố & gián đoạn ghi log**:
  - Tự động gom nhóm các đợt lỗi liên tiếp (`Fatal`/`Error`/`General failure`/`Timed out`/`Unreachable`) và các khoảng trống mất log (logging gap). Biểu đồ vẽ độ trễ cho log ping, hoặc các làn severity cho log thường
  - Nhấn vào bất kỳ sự cố nào để chọn sự cố đó và phóng to ngay khoảng thời gian của nó
- **Xuất dữ liệu**: Xuất các dòng đang lọc ra `.txt` hoặc `.csv` (kèm cột Level/Source/Format, mở trực tiếp trong Excel).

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
