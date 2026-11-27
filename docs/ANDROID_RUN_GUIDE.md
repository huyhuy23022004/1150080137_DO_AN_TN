# Hướng dẫn chạy mobile-app trên Android

Tài liệu này áp dụng cho thư mục `mobile-app/` (Expo SDK 58, React Native) trên Windows.

## 1. Trạng thái hiện tại của máy

- Đã có JDK 21.
- Chưa có `adb`, `ANDROID_HOME`/Android SDK và emulator.
- Code Android đã export bundle thành công; `typecheck`, `lint`, `test` đều pass (81 test / 21 suite mobile).
- Vì chưa có Android SDK/emulator nên chưa thể xác nhận chạy trực tiếp trên máy này.

Có 2 cách chạy:

1. Điện thoại Android thật + Expo Go.
2. Android Emulator + Android Studio.

---

## 2. Chuẩn bị chung

### 2.1. Cài dependency

```powershell
cd mobile-app
npm install
```

### 2.2. Tạo file môi trường

```powershell
Copy-Item .env.example .env
```

Mở `mobile-app/.env` và cấu hình theo cách chạy:

**Android Emulator:**

```dotenv
EXPO_PUBLIC_API_BASE_URL=http://10.0.2.2:3000/api/v1
EXPO_PUBLIC_SOCKET_URL=http://10.0.2.2:3000
EXPO_PUBLIC_SOCKET_PATH=/socket.io
EXPO_PUBLIC_APP_NAME=Mikey Bus
EXPO_PUBLIC_VNPAY_RETURN_PATH=/payments/vnpay/return
```

**Điện thoại thật:**

```dotenv
EXPO_PUBLIC_API_BASE_URL=http://192.168.1.28:3000/api/v1
EXPO_PUBLIC_SOCKET_URL=http://192.168.1.28:3000
EXPO_PUBLIC_SOCKET_PATH=/socket.io
EXPO_PUBLIC_APP_NAME=Mikey Bus
EXPO_PUBLIC_VNPAY_RETURN_PATH=/payments/vnpay/return
```

Tìm IP LAN trên Windows:

```powershell
ipconfig
```

IP LAN hiện tại của máy là `192.168.1.28`.

Lưu ý:

- Điện thoại và máy tính phải cùng mạng Wi-Fi/LAN.
- Mở firewall cho port `3000` nếu điện thoại không gọi được backend.
- Không dùng `localhost` trên emulator hoặc điện thoại thật.
- VNPAY sandbox cấu hình return/IPN theo IP LAN `192.168.1.28:3000`; IPN LAN không được VNPAY bên ngoài gọi tới, mobile vẫn xác nhận qua WebView return + polling trạng thái đơn.

### 2.3. Chạy backend

Backend cần MySQL/Redis theo cấu hình trong `backend/.env`.

```powershell
cd backend
npm run dev
```

Kiểm tra backend:

```powershell
Invoke-WebRequest http://localhost:3000/livez
```

---

## 3. Cách 1: Điện thoại Android thật + Expo Go

Phù hợp để kiểm tra nhanh, không cần cài Android SDK.

### Bước 1: Cài Expo Go

Cài **Expo Go** từ Google Play Store trên điện thoại Android.

### Bước 2: Cấu hình API

Trong `mobile-app/.env`, dùng IP LAN của máy tính:

```dotenv
EXPO_PUBLIC_API_BASE_URL=http://192.168.1.28:3000/api/v1
EXPO_PUBLIC_SOCKET_URL=http://192.168.1.28:3000
```

Nếu IP LAN thay đổi, cập nhật lại `EXPO_PUBLIC_API_BASE_URL` và `EXPO_PUBLIC_SOCKET_URL`.

### Bước 3: Chạy Expo

```powershell
cd mobile-app
npm start
```

Terminal sẽ hiển thị QR code.

### Bước 4: Mở app trên điện thoại

- Mở Expo Go.
- Chọn **Scan QR code**.
- Quét QR trong terminal.

Nếu điện thoại và máy tính không cùng mạng, hoặc Wi-Fi chặn kết nối:

```powershell
npm start -- --tunnel
```

Sau đó quét lại QR.

### Bước 5: Đăng nhập thử

Nếu backend đã seed dữ liệu demo, có thể dùng tài khoản khách hàng:

```text
Số điện thoại: 0901000007
Mật khẩu: Admin@123456
```

### Lưu ý

`npm start` chỉ chạy Expo Dev Server, không tạo file APK. Nếu sau này thêm native module không có trong Expo Go, cần tạo development build.

---

## 4. Cách 2: Android Emulator + Android Studio

Phù hợp khi muốn chạy hoàn toàn trên máy tính.

### Bước 1: Cài Android Studio

Tải và cài Android Studio:

```text
https://developer.android.com/studio
```

Trong Android Studio, vào **Tools > SDK Manager**, cài tối thiểu:

- Android SDK Platform
- Android SDK Platform-Tools
- Android SDK Build-Tools
- Android Emulator
- Một system image Android (ví dụ Android 14/15)

### Bước 2: Cấu hình biến môi trường

Mặc định SDK nằm tại:

```text
C:\Users\<TenNguoiDung>\AppData\Local\Android\Sdk
```

Mở PowerShell và chạy:

```powershell
$env:ANDROID_HOME = "$env:LOCALAPPDATA\Android\Sdk"
$env:ANDROID_SDK_ROOT = $env:ANDROID_HOME
$env:Path += ";$env:ANDROID_HOME\platform-tools;$env:ANDROID_HOME\emulator"
```

Để cấu hình vĩnh viễn, thêm các biến sau vào **Environment Variables** của Windows:

```text
ANDROID_HOME = %LOCALAPPDATA%\Android\Sdk
ANDROID_SDK_ROOT = %LOCALAPPDATA%\Android\Sdk
```

Thêm vào `Path`:

```text
%LOCALAPPDATA%\Android\Sdk\platform-tools
%LOCALAPPDATA%\Android\Sdk\emulator
```

Mở PowerShell mới và kiểm tra:

```powershell
adb version
emulator -list-avds
```

### Bước 3: Tạo máy ảo Android

Trong Android Studio:

1. Mở **Device Manager**.
2. Chọn **Create Virtual Device**.
3. Chọn dòng điện thoại, ví dụ Pixel.
4. Chọn system image đã cài.
5. Đặt tên AVD và hoàn tất.

### Bước 4: Khởi động emulator

```powershell
emulator -list-avds
emulator -avd <Ten_AVD>
```

Ví dụ:

```powershell
emulator -avd Pixel_8_API_35
```

Kiểm tra thiết bị đã kết nối:

```powershell
adb devices
```

Kết quả mong đợi có dòng:

```text
emulator-5554    device
```

### Bước 5: Cấu hình API cho emulator

Trong `mobile-app/.env`:

```dotenv
EXPO_PUBLIC_API_BASE_URL=http://10.0.2.2:3000/api/v1
EXPO_PUBLIC_SOCKET_URL=http://10.0.2.2:3000
```

`10.0.2.2` là địa chỉ đặc biệt để emulator truy cập `localhost` của máy tính.

### Bước 6: Chạy app

```powershell
cd mobile-app
npm run android
```

Lệnh này tương đương:

```powershell
expo start --android
```

Nếu emulator chưa có Expo Go, Expo CLI có thể yêu cầu cài. Làm theo hướng dẫn trên terminal.

### Bước 7: Kiểm tra

- App mở trong emulator.
- Đăng nhập bằng tài khoản demo (`0901000007` / `Admin@123456` cho khách; `0901000001` cho tài xế).
- Kiểm tra danh sách chuyến, chọn ghế, đặt vé, VNPAY sandbox, QR vé, hủy vé/hoàn tiền.
- Với tài xế: mở chuyến được phân công, xác nhận khách lên xe một chạm hoặc quét QR/nhập mã vé.
- Nếu API lỗi, kiểm tra lại `EXPO_PUBLIC_API_BASE_URL` và backend có đang chạy không.

---

## 5. Lệnh nhanh

| Mục đích              | Lệnh                                 |
| --------------------- | ------------------------------------ |
| Chạy Expo Dev Server  | `npm start`                          |
| Chạy trên Android     | `npm run android`                    |
| Chạy qua tunnel       | `npm start -- --tunnel`              |
| Xóa cache Metro       | `npx expo start -c`                  |
| Kiểm tra type         | `npm run typecheck`                  |
| Kiểm tra lint         | `npm run lint`                       |
| Chạy test             | `npm test`                           |
| Kiểm tra Expo         | `npx expo-doctor`                    |
| Export bundle Android | `npx expo export --platform android` |

Lưu ý: `npm run ios` tương đương `expo start --ios`, chỉ dùng được trên macOS có Xcode/iOS Simulator. Trên Windows và phạm vi Android hiện tại, không cần dùng lệnh này.

---

## 6. Lỗi thường gặp

### `adb` hoặc `emulator` không được nhận diện

- Chưa thêm `platform-tools`/`emulator` vào `Path`.
- Mở PowerShell mới sau khi cấu hình biến môi trường.

### Điện thoại thật không kết nối được backend

- Sai IP LAN trong `.env`.
- Điện thoại và máy tính khác mạng.
- Firewall Windows chặn port `3000`.
- Thử `npm start -- --tunnel`.

### Emulator gọi `localhost` bị lỗi

Dùng:

```dotenv
EXPO_PUBLIC_API_BASE_URL=http://10.0.2.2:3000/api/v1
```

### VNPAY không cập nhật đơn

- Kiểm tra `VNP_TMN_CODE`, `VNP_HASH_SECRET`, `VNP_RETURN_URL` trong `backend/.env`.
- Return URL phải trỏ tới IP LAN backend nếu test trên điện thoại thật.
- VNPAY bên ngoài không gọi được IPN LAN; dùng return + polling trạng thái đơn khi test sandbox local.

### Port 8081 bị chiếm

```powershell
npx expo start --port 8082
```

### Thay đổi `.env` nhưng app không nhận

- Dừng Expo rồi chạy lại.
- Xóa cache:

```powershell
npx expo start -c
```
