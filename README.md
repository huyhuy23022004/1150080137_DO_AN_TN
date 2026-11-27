# Mikey Bus System

Hệ thống quản lý và đặt vé xe khách trực tuyến gồm backend API, Web Admin và ứng dụng di động cho hành khách/tài xế.

## Thành phần

| Thư mục           | Mô tả                                                             | Cổng mặc định   |
| ----------------- | ----------------------------------------------------------------- | --------------- |
| `backend/`        | REST API, Socket.IO, MySQL, Redis, VNPAY, QR, báo cáo, bảng lương | `3000`          |
| `frontend-admin/` | Web quản trị cho ADMIN/QLCN/ĐIỀU HÀNH/NVPV                        | `5174`          |
| `mobile-app/`     | Expo/React Native cho `KHACH_HANG` và `TAI_XE`                    | Expo Dev Server |
| `docs/`           | Kiến trúc, kế hoạch frontend/mobile, hướng dẫn Android            | —               |

## Công nghệ

- Backend: Node.js 20+, TypeScript, Express 5, MySQL 8, Redis 7, `mysql2/promise`, JWT, `qrcode`, `exceljs`.
- Web Admin: React 18, Vite 7, Ant Design 5, TanStack Query, Zustand, Socket.IO client, Recharts.
- Mobile: Expo SDK 58, React Native, TypeScript strict, React Navigation, Redux Toolkit, Axios, `expo-camera`, WebView.
- Hạ tầng local: MySQL, Redis, Docker Compose (tùy chọn).

## Chạy nhanh

### 1. Backend

```powershell
cd backend
npm install
Copy-Item .env.example .env
npm run db:setup
npm run dev
```

Cấu hình tối thiểu trong `backend/.env`:

```dotenv
DB_HOST=127.0.0.1
DB_PORT=3306
DB_USER=futa
DB_PASSWORD=futa_dev_password
DB_NAME=quan_ly_ve_xe
REDIS_HOST=127.0.0.1
REDIS_PORT=6379
ADMIN_PHONE=0900000000
ADMIN_PASSWORD=Admin@123456
ADMIN_EMAIL=admin@mikeybus.vn
SEED_DEMO_DATA=true
```

Để test quên mật khẩu bằng email thật, điền thêm `SMTP_*` trong `backend/.env` bằng Gmail App Password. Nếu để trống ở development, OTP sẽ được log ra console backend.

Kiểm tra: `http://localhost:3000/livez` và `http://localhost:3000/healthz`.

### 2. Web Admin

```powershell
cd frontend-admin
npm install
```

Tạo `frontend-admin/.env.local`:

```dotenv
VITE_API_BASE_URL=http://localhost:3000/api/v1
VITE_SOCKET_URL=http://localhost:3000
VITE_SOCKET_PATH=/socket.io
VITE_APP_NAME=Mikey Bus Admin
```

```powershell
npm run dev
```

Mở `http://localhost:5174`. Backend cần `CORS_ORIGINS` và `SOCKET_CORS_ORIGINS` chứa origin này.

### 3. Mobile

```powershell
cd mobile-app
npm install
Copy-Item .env.example .env
npm start
```

- Android Emulator: `EXPO_PUBLIC_API_BASE_URL=http://10.0.2.2:3000/api/v1`.
- Thiết bị thật: dùng IP LAN máy chạy backend; môi trường hiện tại là `192.168.1.28`.
- Chi tiết: [`docs/ANDROID_RUN_GUIDE.md`](docs/ANDROID_RUN_GUIDE.md).

## Tài khoản demo

Mật khẩu chung: `Admin@123456`.

| Số điện thoại | Email demo                          | Vai trò              | Ghi chú           |
| ------------- | ----------------------------------- | -------------------- | ----------------- |
| `0900000000`  | `admin@mikeybus.vn`                 | `QUAN_TRI_VIEN`      | Quản trị hệ thống |
| `0901000008`  | `admin.demo@mikeybus.vn`            | `QUAN_TRI_VIEN`      | Quản trị hệ thống |
| `0901000003`  | `quanly.mientay@mikeybus.vn`        | `QUAN_LY_CHI_NHANH`  | PV_MIEN_TAY       |
| `0901000004`  | `nhanvien.mientay@mikeybus.vn`      | `NHAN_VIEN_PHONG_VE` | PV_MIEN_TAY       |
| `0901000005`  | `nhanvien.lehongphong@mikeybus.vn`  | `NHAN_VIEN_PHONG_VE` | PV_LE_HONG_PHONG  |
| `0901000006`  | `dieuhanh@mikeybus.vn`              | `DIEU_HANH`          | PV_MIEN_TAY       |
| `0901000001`  | `taixe.nguyenvantai@mikeybus.vn`    | `TAI_XE`             | Mobile tài xế     |
| `0901000002`  | `taixe.tranminhphuc@mikeybus.vn`    | `TAI_XE`             | Mobile tài xế     |
| `0901000007`  | `khachhang.hoanganh@mikeybus.vn`    | `KHACH_HANG`         | Mobile hành khách |

Chỉ dùng tài khoản demo cho môi trường local; đổi mật khẩu và secret trước khi triển khai thật.

## Chức năng chính

- Khai thác tuyến `TP. Hồ Chí Minh` ↔ các tỉnh trong danh sách hỗ trợ; validate một đầu bắt buộc là hub.
- Tìm chuyến, sơ đồ ghế hai tầng realtime, giữ/nhả ghế qua Socket.IO.
- Đặt vé, thanh toán tiền mặt tại quầy hoặc VNPAY Sandbox.
- QR vé, soát vé bằng `ma_qr`/`ma_ve`, tài xế xác nhận khách lên xe.
- Hủy vé/hoàn tiền, giải phóng ghế, lưu lý do/thời gian/người hoàn.
- Hủy chuyến tự động sau 30 phút hoặc thủ công kèm lý do.
- Thống kê doanh thu ngày/tháng/năm, doanh thu gộp/hoàn/thuần, báo cáo tài chính.
- Xuất Excel báo cáo, danh sách chuyến và bảng lương.
- Ca làm việc, cấu hình lương, tính lương, điều chỉnh, chi trả/khóa bảng lương.
- Quên/đặt lại mật khẩu bằng OTP 6 số qua email cho Mobile và Web Admin.
- RBAC 6 vai trò, phân quyền đa chi nhánh theo tỉnh xuất phát/chi nhánh bán, refresh token rotation.
- Đồng bộ trạng thái vận hành Đội xe với chuyến đang chạy/sắp chạy; chặn bảo dưỡng khi còn chuyến.

## Cơ sở dữ liệu

- 18 bảng nghiệp vụ.
- Migration: `backend/database/migrations/001_init.sql` → `006_password_reset_otp.sql`.
- Seed: `backend/database/seeds/001_base_data.sql`.
- Chạy lại: `npm run db:migrate`, `npm run db:seed` hoặc `npm run db:setup`.

## Kiểm thử

```powershell
cd backend
npm run typecheck
npm run lint
npm test
npm run build

cd ../frontend-admin
npm run typecheck
npm run lint
npm run format:check
npm test
npm run build

cd ../mobile-app
npm run typecheck
npm run lint
npm run format:check
npm test
npx expo-doctor
```

Hiện trạng: backend **255 test / 37 file**, frontend-admin **63 test / 22 file**, mobile **81 test / 21 suite**.

## Lưu ý cấu hình

- Không commit `.env` hoặc secret.
- Backend lưu thời gian UTC; UI hiển thị GMT+7.
- Tiền và BIGINT truyền dạng string để tránh mất chính xác.
- VNPAY sandbox cấu hình qua `VNP_TMN_CODE`, `VNP_HASH_SECRET`, `VNP_RETURN_URL`, `VNP_IPN_URL`.
- Với test local trên điện thoại thật, return URL phải dùng IP LAN; VNPAY bên ngoài không gọi được IPN LAN nên mobile xác nhận qua return + polling trạng thái đơn.
- `DB_USER`/`DB_PASSWORD` local mặc định vẫn là `futa` dù thương hiệu hiển thị là Mikey Bus.

## Tài liệu

- [`docs/ARCHITECTURE_PLAN.md`](docs/ARCHITECTURE_PLAN.md)
- [`docs/FRONTEND_ADMIN_PLAN.md`](docs/FRONTEND_ADMIN_PLAN.md)
- [`docs/MOBILE_APP_PLAN.md`](docs/MOBILE_APP_PLAN.md)
- [`docs/ANDROID_RUN_GUIDE.md`](docs/ANDROID_RUN_GUIDE.md)
- [`backend/README.md`](backend/README.md)
- [`frontend-admin/README.md`](frontend-admin/README.md)
- [`mobile-app/README.md`](mobile-app/README.md)
