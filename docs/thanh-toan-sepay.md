# Thanh toán VietQR bằng SePay

## Thanh toán trong Đơn của tôi

1. Khách quét QR của bàn, chọn món và bấm **Xác nhận gọi món** trong giỏ hàng để gửi đơn.
2. Khách mở **Đơn của tôi**. Chọn **Thanh toán tiền mặt** để gửi yêu cầu đến nhân viên, hoặc chọn **Thanh toán chuyển khoản** để xem VietQR ngay tại đây.
3. VietQR hiển thị số tiền còn phải trả của cả bàn sau giảm giá và nội dung chuyển khoản. QR có hiệu lực 15 phút trong SmartRes. Bấm tạo lại khi hóa đơn và cấu hình giữ nguyên sẽ trả cùng mã còn hạn.
4. Màn hình thanh toán kiểm tra trạng thái mỗi 3 giây và báo thành công khi SmartRes nhận và đối chiếu webhook. Nếu khách trả trước, bếp và nhân viên vẫn thấy món cần làm hoặc phục vụ. Bàn tiếp tục phục vụ khách. Khi khách đã rời bàn và tất cả món đã được phục vụ, nhân viên có thể bấm **Kết thúc lượt** trong chi tiết bàn.

Thu ngân hoặc quản lý cũng có thể mở hóa đơn và bấm **VietQR SePay** khi cần hỗ trợ tại quầy.

## Cấu hình

1. Dùng tài khoản nhận tiền đã liên kết SePay có hỗ trợ webhook giao dịch ngân hàng và giữ được nội dung chuyển khoản khi quét QR. Luồng này dùng QR chuyển khoản vào tài khoản, cần cấu hình khác nếu ngân hàng yêu cầu tài khoản ảo hoặc nội dung cố định. Kiểm tra theo [tài liệu QR của SePay](https://developer.sepay.vn/vi/tien-ich-khac/tao-qr-code).
2. Trong `.env` ở máy chủ, đặt `SEPAY_BANK_ACCOUNT` bằng đúng tài khoản thụ hưởng, `SEPAY_BANK_CODE` bằng mã ngân hàng theo tài liệu QR, và `SEPAY_WEBHOOK_SECRET` bằng bí mật HMAC ngẫu nhiên ít nhất 32 ký tự. Tạo bí mật riêng bằng `node -e "process.stdout.write(require('node:crypto').randomBytes(32).toString('hex'))"` và chỉ lưu ở máy chủ và trang cấu hình SePay. Tắt tính năng bằng cách để trống các biến.
3. Chạy `npm run setup:customer`, rồi khởi động lại `npm run dev:customer` và `npm --workspace apps/api run dev:staff`. Cả hai API phải dùng cùng MySQL. Migration thêm `sepay_payment_intents` và `sepay_transactions` vào schema thu ngân.
4. Đưa **đúng đường dẫn** `POST /api/payments/sepay/webhook` của Customer API cổng `4010` ra một URL HTTPS để SePay truy cập. Cấu hình reverse proxy cho endpoint này và giữ Staff API cổng `4000` ở mạng nội bộ. Không cấu hình URL webhook bằng localhost hoặc IP Wi-Fi của máy.
5. Trong SePay, thêm webhook sự kiện **Có tiền vào**, chọn đúng tài khoản, định dạng **JSON**, xác thực **HMAC-SHA256** và dùng cùng secret. Bật gửi lại khi server trả mã ngoài 2xx. Nếu tài khoản lọc theo mã thanh toán thì cho phép mã `SRP` và 16 ký tự hex theo sau, hoặc bỏ bộ lọc mã để SmartRes đối chiếu nội dung. [Cách tạo webhook](https://docs.sepay.vn/tich-hop-webhooks.html) · [Xác thực HMAC](https://developer.sepay.vn/vi/sepay-webhooks/xac-thuc)

## Đối soát

SmartRes đối chiếu chữ ký trên body gốc, thời điểm ký trong 5 phút, giao dịch tiền vào, mã chuyển khoản, tài khoản nhận và đúng toàn bộ số tiền. Hóa đơn phải khớp phiên bản khi tạo QR. Mỗi ID giao dịch chỉ được ghi một lần. Webhook hợp lệ với giao dịch không thuộc SmartRes được xác nhận đã nhận nhưng không chốt hóa đơn nào.

Khi giao dịch khớp, cùng một transaction MySQL lưu biên nhận, đánh dấu đơn đã trả và ghi nhận lượt dùng mã giảm giá nếu có. Với hóa đơn đã phục vụ xong, SmartRes trả bàn về trạng thái trống và thu hồi phiên gọi món. Khách vẫn xem được kết quả thanh toán trong phiên trình duyệt đó. Báo cáo ghi phương thức **Chuyển khoản**. Snapshot có trường `paymentProvider: sepay` và ID giao dịch SePay.

Nếu thông tin lệch, QR hết hạn, hoặc hóa đơn đã được chốt hay chỉnh sửa, thu ngân sẽ thấy yêu cầu đối soát. So mã chuyển khoản và số tiền với giao dịch trong SePay. Bảng `sepay_transactions` lưu ID giao dịch, mã QR, số tiền và kết quả xử lý để tra cứu khi cần. Nếu đã hiển thị QR hoặc khách đã chuyển, kiểm tra SePay trước khi yêu cầu chuyển lần nữa hoặc xác nhận thủ công. Hạn 15 phút chỉ chặn SmartRes tự chốt, ảnh QR cũ vẫn có thể chuyển tiền vào ngân hàng.

## Kiểm thử

```powershell
npm --workspace apps/api run test:sepay
```

Lệnh tạo database kiểm thử riêng từ thông tin MySQL đang cấu hình và gửi webhook ký HMAC qua loopback. Để kiểm tra kết nối với SePay, dùng [Test mode của SePay](https://developer.sepay.vn/en/tien-ich-khac/test-mode/tao-webhook), trỏ webhook test vào URL HTTPS và dùng đúng số tài khoản giả lập trong cấu hình máy thử. Kiểm tra một giao dịch đúng số tiền, gửi lại cùng giao dịch và một giao dịch sai số tiền trên một hóa đơn khác. Giao dịch thật chỉ nên kiểm tra sau khi xác nhận đúng tài khoản nhận và môi trường webhook.
