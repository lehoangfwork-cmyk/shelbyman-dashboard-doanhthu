# ShelbyMan · Dashboard doanh thu

Dashboard xem doanh thu theo **Ngày / Tuần / Tháng**, đọc trực tiếp từ Google Sheet
"[DT] SHELBYMAN DOANH THU". Mọi dữ liệu gốc nằm ở Google Sheet: mỗi ngày chỉ cần dán dữ liệu
mới vào tab **Data**, dashboard tự cập nhật (tối đa khoảng 1 phút, hoặc bấm **Làm mới**).

```
Google Sheet (tab Data + tab KPI)
        │  Apps Script gom số theo ngày × chi nhánh × kênh, kiểm tra mật khẩu
        ▼
Web App URL (JSON, ~50 KB)
        │
        ▼
Netlify (thư mục web/) ── trình duyệt đăng nhập bằng mật khẩu
```

## Cách tính (giống sheet DT T12)

| Chỉ số | Cách tính |
|---|---|
| Thực thu | Cột AB "Doanh thu thực", đơn "Đã hoàn thành", theo **ngày hoàn thành** (cột D) |
| Công nợ | Cột AA "Còn phải trả", theo **ngày đặt hàng** (cột C), mọi trạng thái |
| Doanh thu | Thực thu + Công nợ |
| Kênh | POS → Cửa hàng; Facebook, FB Live → Facebook; TikTokShop, TikTok, Tiktok for Business → TikTok; Shopee; Instagram; Website |
| Nguồn khác | Zalo, Zalo OA, Đo đóng riêng, Đơn đổi, Admin: giống DT T12, chỉ tính **công nợ**, không tính thực thu |
| KPI | Tab **KPI**: theo chi nhánh (dùng cho số tổng) và theo kênh. KPI ngày = KPI tháng ÷ số ngày trong tháng |

Muốn tính cả thực thu của nguồn khác: trong `Code.gs` đặt `TINH_TAT_CA_NGUON: true`.

## Bước 1. Cài Apps Script vào Google Sheet

1. Mở file Google Sheet → **Tiện ích mở rộng → Apps Script**.
2. Xóa nội dung có sẵn, dán toàn bộ file [`apps-script/Code.gs`](apps-script/Code.gs).
3. Trong trình soạn Apps Script, sửa dòng `TOKEN: 'DOI-MAT-KHAU-NAY'` thành mật khẩu riêng (dài, khó đoán). Đây là mật khẩu đăng nhập dashboard.
4. Bấm **Lưu**. Chọn hàm `kiemTra` → **Chạy** → cấp quyền. Xem **Nhật ký thực thi**: số doanh thu tháng phải bằng số trong sheet DT của tháng đó.
   Không ghi mật khẩu thật vào repo GitHub (repo công khai): chỉ sửa `TOKEN` trong trình soạn Apps Script.
5. **Triển khai → Tùy chọn triển khai mới** → loại **Ứng dụng web**:
   - Thực thi dưới dạng: **Tôi**
   - Người có quyền truy cập: **Bất kỳ ai**
6. Bấm **Triển khai**, sao chép **URL ứng dụng web** (dạng `https://script.google.com/macros/s/.../exec`).

"Bất kỳ ai" chỉ cho phép gọi URL; không có đúng mật khẩu thì script không trả số liệu. File Sheet vẫn giữ chế độ chia sẻ như cũ.

Khi sửa `Code.gs` sau này: **Triển khai → Quản lý triển khai → sửa (bút chì) → Phiên bản: Mới → Triển khai**, URL giữ nguyên.

## Bước 2. Điền URL vào dashboard

Mở [`web/config.js`](web/config.js), dán URL vào `APPS_SCRIPT_URL`, commit lên GitHub.

## Bước 3. Đưa lên Netlify

1. Vào app.netlify.com → **Add new site → Import an existing project → GitHub** → chọn repo này.
2. Netlify tự đọc `netlify.toml` (thư mục publish là `web`, không cần build). Bấm **Deploy**.
3. Mở link Netlify, nhập mật khẩu ở Bước 1.3.

Mỗi lần đẩy code mới lên GitHub, Netlify tự deploy lại.

## Hằng ngày

- Dán dữ liệu ngày mới vào tab **Data** (giữ nguyên cột như hiện tại).
- Đầu tháng: thêm 1 dòng trong tab **KPI** (cột Tháng ghi `01/mm/yyyy`).
- Dashboard mặc định hiện số đến **hôm qua**; chọn ngày hôm nay trong ô "Ngày xem" nếu muốn xem số đang chạy.

## Cấu trúc

```
apps-script/Code.gs   API đọc Sheet (dán vào Apps Script)
web/index.html        Giao diện
web/styles.css        Màu và bố cục (navy ShelbyMan)
web/app.js            Tính toán và vẽ biểu đồ
web/config.js         URL Apps Script
web/vendor/           Chart.js 4.4.1 (MIT)
netlify.toml          Cấu hình Netlify
```
