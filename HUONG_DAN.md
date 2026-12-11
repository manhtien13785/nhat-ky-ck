# Đưa app lên GitHub và dùng trên điện thoại

Làm một lần, khoảng 15 phút.

## 1. Tạo repo
1. Đăng ký hoặc đăng nhập https://github.com.
2. Bấm **New repository**, đặt tên (ví dụ `nhat-ky-ck`), chọn **Public**, bấm **Create**.
3. Bấm **uploading an existing file**, kéo toàn bộ **nội dung** thư mục này vào (docs, scripts, .github, requirements.txt, .gitignore), rồi **Commit changes**.
4. Kiểm tra repo có file `.github/workflows/daily.yml`. Nếu thiếu: **Add file → Create new file**, gõ đúng đường dẫn đó và dán nội dung vào.

Không tải file Excel lên repo.

## 2. Đặt mật khẩu và API key
**Settings → Secrets and variables → Actions → New repository secret**

| Tên | Giá trị |
|---|---|
| `APP_PASSPHRASE` | Mật khẩu bạn tự đặt, nên là câu dài từ 16 ký tự, không dùng lại ở nơi khác |
| `ANTHROPIC_API_KEY` | Key tạo tại https://console.anthropic.com (tính tiền riêng, không nằm trong gói claude.ai) |

Chưa có API key thì app vẫn chạy với khuyến nghị theo quy tắc.
Muốn dùng model rẻ hơn: thêm **variable** `CLAUDE_MODEL`, ví dụ `claude-sonnet-5-5`.

## 3. Bật trang web
**Settings → Pages → Deploy from a branch → main, thư mục /docs → Save**.
Sau vài phút, địa chỉ app là `https://<tên-tài-khoản>.github.io/<tên-repo>/`.

## 4. Tạo token để app lưu được dữ liệu
GitHub → ảnh đại diện → **Settings → Developer settings → Fine-grained tokens → Generate new token**
- Repository access: **Only select repositories** → chọn đúng repo này.
- Permissions: **Contents: Read and write**, **Actions: Read and write**.

Chỉ dán token vào mục Cài đặt của app, không gửi cho ai. Khi token hết hạn thì tạo lại.

## 5. Nạp dữ liệu
1. Mở địa chỉ app, nhập đúng mật khẩu ở bước 2.
2. **Cài đặt**: điền repo `tài-khoản/tên-repo` và token → **Lưu kết nối**.
3. Chọn file `Workbook1.xlsx`.
4. Xem mục **Dữ liệu cần kiểm tra**, rồi vào **Danh mục**, chạm vào mã nào sai để sửa số lượng và giá vốn.
5. Bấm **Cập nhật ngay**, chờ 3-5 phút rồi mở lại.

Trên điện thoại: mở địa chỉ app → Chia sẻ → **Thêm vào màn hình chính**.

## Dùng hàng ngày
- App tự cập nhật lúc khoảng 15:45 từ thứ 2 đến thứ 6 (GitHub có thể trễ vài chục phút).
- Giao dịch mới: ghi ở mục **Nhật ký**, hoặc sửa Excel rồi nạp lại. Nạp lại không làm mất lệnh đã ghi trong app, và lệnh trùng khớp hoàn toàn chỉ tính một lần.
- Nếu nạp lại Excel với ngày hoặc giá khác lệnh đã ghi trong app, lệnh đó bị tính hai lần: hãy xoá bản ghi trong app.

## Giới hạn
- Dữ liệu trên repo được mã hoá, nhưng repo công khai nên độ an toàn phụ thuộc vào độ mạnh của mật khẩu.
- Giá, quyền, tin lấy từ các API công khai không chính thức (VNDirect, Entrade, RSS Vietstock). Nguồn có thể đổi hoặc chặn máy chủ GitHub; hãy kiểm tra ở lần chạy đầu trong tab **Actions**.
- Cổ tức bằng tiền không được cộng vào lãi/lỗ.
- Khuyến nghị chỉ để tham khảo, không bảo đảm lợi nhuận.
