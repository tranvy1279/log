# Log Checker

Ứng dụng đọc, lọc và phân tích file log đa lĩnh vực (theme đen): log ứng dụng, web server, cơ sở dữ liệu, hệ thống, thiết bị, dịch vụ... Định dạng được tự nhận diện theo từng dòng, nên một file trộn nhiều định dạng vẫn đọc được. Sự kiện được phân mức **Fatal / Error / Warning / Info / Debug** (kèm **OK / Timeout / Không kết nối được** cho các dòng trạng thái kết nối), tham khảo cách tổ chức của klogg, LogViewPlus, Grafana/Loki và Kibana: dòng thời gian theo mức độ, lọc theo nguồn, bookmark, tìm kiếm loại trừ.

| Định dạng | Ví dụ |
|---|---|
| JSON Lines | `{"time":"2026-12-20T15:04:05Z","level":"error","msg":"db timeout","service":"api"}` (level số kiểu pino 10–60 cũng được) |
| logfmt | `level=error ts=1797750000 msg="disk full" app=worker` |
| Syslog RFC3164 | `Dec 20 15:04:05 myhost sshd[123]: Accepted password` |
| Syslog RFC5424 | `<131>1 2026-12-20T15:04:05Z myhost myapp 123 ID1 - connection failed` (severity lấy từ PRI) |
| Apache/Nginx access | `10.0.0.1 - vy [20/Dec/2026:15:04:05 +0700] "GET / HTTP/1.1" 503 1234` (5xx=Error, 4xx=Warning) |
| Apache error | `[Sun Dec 20 15:04:05.123456 2026] [error] [client 1.2.3.4] file not found` |
| Log4j / generic | `2026-12-20 15:04:05,123 INFO [main] com.example.App - started` |
| Timestamp khác | ISO 8601, `YYYY-MM-DD HH:mm:ss`, `DD/MM/YYYY`, `DD-MM-YYYY`, `MM/DD/YYYY` (chỉ khi không mơ hồ), epoch giây/ms, giờ thuần `HH:mm:ss` |
| Severity thuần | `ERROR disk full`, `[WARN] low memory` (không cần timestamp) |
| Mạng (Windows) | `19/12/2026  9:18:05,06 - <trạng thái kết nối tới 172.17.50.213>` |

Chip lọc mức độ được tạo động theo đúng các loại có trong file. Dòng stack trace (không timestamp, không severity) được gộp vào sự kiện gốc phía trên thay vì bị loại; dòng severity không timestamp kế thừa thời gian của sự kiện trước. Hỗ trợ file `.log .txt .json .jsonl .ndjson .csv .out`, mã hoá UTF-8 và UTF-16 (nhận diện BOM). Định dạng đã nhận diện hiện ở thanh trên cùng.

## Giao diện & phím tắt

Giao diện chia 3 tab — **Tổng quan** (KPI tổng quát: tổng sự kiện, Error/Fatal, Warning, Info/Debug/OK, số nguồn + biểu đồ theo mức độ), **Sự cố** (đợt lỗi/gián đoạn), **Chi tiết log** (bảng `# / Thời gian / Mức độ / Nguồn / Định dạng / Nội dung`) — mỗi tab đều có nút **← Trở về**. Phím tắt: `1`/`2`/`3` chuyển tab, `Alt+←` trở về, `/` nhảy tới ô tìm kiếm, `Enter` xác nhận tìm kiếm, `F3`/`Shift+F3` (hoặc `Ctrl+G`) nhảy kết quả tiếp/trước, `B` bookmark sự kiện đã chọn, `Esc` đóng khung chọn thời gian / bỏ chọn sự kiện. Trên biểu đồ: **kéo chuột qua phải để phóng to**, **kéo chuột qua trái để thu nhỏ** (vùng kéo trái hiện màu vàng kèm hệ số ×). Nhấn một sự cố sẽ tự chuyển sang tab Tổng quan; tìm kiếm có nội dung sẽ tự chuyển sang tab Chi tiết log.

## Tính năng chính

- **Đọc log nhanh (file lớn & gộp nhiều file)**: kéo thả hoặc chọn một/nhiều file, tự nhận diện định dạng, mức độ và nguồn (logger/app/service/host) từng dòng.
- **Lọc theo khoảng ngày & giờ chính xác tới giây**:
  - Khung chọn thời gian kiểu Grafana: một ô gọn hiện khoảng đang xem, bấm mở bảng gồm **Chọn nhanh** (`Toàn bộ`, `15 phút cuối`, `1 giờ cuối`, `6 giờ cuối`, `24 giờ cuối`), **Dùng gần đây** (5 khoảng tuyệt đối gần nhất) và **Khoảng tuyệt đối** (giờ dạng 24h tách từng đoạn `HH:MM:SS`: bấm vào đoạn giờ/phút/giây để gõ trực tiếp — giờ 00–23, phút/giây 00–59, gõ vượt khoảng sẽ bị từ chối chứ không tự sửa; cuộn chuột hoặc phím ↑/↓ trên một đoạn để tăng/giảm, Shift+cuộn nhảy 10). Chọn theo từng ngày có trong log vẫn ở ngoài khung.
  - Kéo phải trên biểu đồ để phóng to, kéo trái để thu nhỏ tỉ lệ theo khoảng cách kéo; nút **Zoom out** thu nhỏ từng bước, **Xem toàn bộ** về hết dữ liệu.
  - Sửa ô Từ/Đến rồi bấm **Áp dụng** (hoặc Enter) mới có hiệu lực. Chọn vượt khoảng dữ liệu hiện có sẽ hiện cảnh báo kèm nút **Cắt về dữ liệu thật**; chọn Từ sau Đến có nút **Đảo Từ/Đến**.
- **Lọc sự kiện linh hoạt**:
  - Bật/tắt từng mức độ có trong file (chip động kèm số lượng), phím tắt nhanh **Tất cả / Chỉ lỗi / Chỉ Warning**; lọc thêm theo nguồn.
  - Tìm kiếm theo nội dung, `#dòng` hoặc `/regex/`; nhiều từ là AND, từ có dấu `-` là loại trừ (ví dụ `error -healthcheck`). Bấm **Tìm** hoặc **Enter** để xác nhận, ↑/↓ hoặc `F3` nhảy giữa kết quả.
  - **Trỏ chọn sự kiện** từ biểu đồ, danh sách sự cố hoặc dòng trong bảng; thanh "Đã chọn" hiện chi tiết.
  - **Chỉ điểm chuyển trạng thái** để xem mốc bắt đầu lỗi và lúc hồi phục; **Bookmark** (phím `B`) lưu trong trình duyệt.
- **Sự cố & gián đoạn**: tự gom các đợt lỗi liên tiếp (Fatal/Error/Timeout/Không kết nối được) và khoảng trống mất log; biểu đồ vẽ các làn mức độ theo thời gian. Nhấn sự cố để phóng to đúng khoảng của nó.
- **Xuất dữ liệu**: các dòng đang lọc ra `.txt` hoặc `.csv` (cột Line/Timestamp/EventType/Level/Source/Format/Host/Message).

## Cách chạy

### Cách 1: Chạy trực tiếp file `.exe` (độc lập, không cần Node.js)
- Nhấp đúp `LogChecker.exe` để mở cửa sổ ứng dụng thật (WinForms + WebView2, không phải cửa sổ Edge). Cần WebView2 Runtime — có sẵn trên Windows 11 và máy đã cài Edge; nếu không khởi tạo được, app tự mở bằng cửa sổ Edge/Chrome dự phòng, rồi tới trình duyệt mặc định.
- Hoặc **kéo trực tiếp file log thả lên `LogChecker.exe`** (hoặc chạy `LogChecker.exe "C:\duong\dan\app.log"`) để nạp sẵn file đó khi mở (nút `↻ Tải lại` cập nhật nếu file vẫn đang ghi tiếp).
- File `LogChecker.exe` đóng gói sẵn toàn bộ giao diện, chép sang thư mục/máy Windows khác vẫn dùng được. Dữ liệu phụ (profile WebView2, log lỗi) nằm ở `%LOCALAPPDATA%\LogChecker\` — bản cũ dùng thư mục tên khác, không tự chuyển sang.

### Cách 2: Launcher trên Windows
- Nhấp đúp `start.bat`, hoặc kéo file log thả lên `start.bat`.

### Cách 3: Node.js
```bash
npm start
# Hoặc nạp sẵn 1 file log khi mở:
node server.js --open "C:\duong\dan\app.log"
```

### Cách 4: Mở trực tiếp không cần server
- Mở `public/index.html` bằng Chrome/Edge rồi kéo thả file log vào.

## Build lại file `.exe` (khi chỉnh sửa code)

```bash
npm run build:exe
```

Lệnh này tạo `LogChecker.exe` (một file duy nhất, đã nhúng giao diện + thư viện WebView2) bằng trình biên dịch C# có sẵn trên Windows. **Lần build đầu cần internet một lần** để tải WebView2 SDK từ NuGet vào `desktop\.webview2\` (các lần sau dùng bản đã tải). **Build tại máy Windows** — bản biên dịch chéo từ hệ điều hành khác có thể không chạy đúng.

## Chạy kiểm thử

```bash
npm test
```
