import { config } from '../../config/env';
import type { VnpayProcessResult } from './payments.types';

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#039;');
}

function appendQuery(url: string, params: Record<string, string>): string {
  const separator = url.includes('?') ? '&' : '?';
  const query = new URLSearchParams(params).toString();
  return query ? `${url}${separator}${query}` : url;
}

export function renderVnpayReturnPage(result: VnpayProcessResult): string {
  const success = result.thanh_cong;
  const status = success ? 'success' : 'failed';
  const bookingId = result.ma_don_ve ?? '';
  const orderCode = result.ma_dinh_danh_don ?? '';
  const deepLink = appendQuery(`${config.vnpay.mobileDeeplinkScheme}://payment/result`, {
    bookingId,
    status,
    orderCode,
  });
  const webUrl = appendQuery(config.vnpay.resultRedirectUrl, {
    bookingId,
    status,
    orderCode,
  });
  const bridgePayload = JSON.stringify({
    type: 'vnpay_return',
    status,
    bookingId,
    orderCode,
    rspCode: result.rsp_code,
    alreadyConfirmed: result.already_confirmed,
  }).replaceAll('<', '\\u003c');

  const title = success ? 'Thanh toán thành công' : 'Thanh toán chưa hoàn tất';
  const message = result.message;
  const accent = success ? '#18794E' : '#B42318';
  const accentSoft = success ? '#E7F6ED' : '#FEE4E2';

  return `<!doctype html>
<html lang="vi">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${escapeHtml(title)} - Mikey Bus</title>
  <style>
    * { box-sizing: border-box; }
    body {
      margin: 0;
      min-height: 100vh;
      display: grid;
      place-items: center;
      padding: 24px;
      background: #F6F8F4;
      color: #17231B;
      font-family: Arial, Helvetica, sans-serif;
    }
    .card {
      width: 100%;
      max-width: 440px;
      border: 1px solid #DBE4DC;
      border-radius: 20px;
      padding: 28px;
      background: #fff;
      box-shadow: 0 12px 30px rgba(13, 31, 20, 0.08);
    }
    .brand { text-align: center; font-size: 18px; font-weight: 800; color: #0B6B3A; }
    .icon {
      width: 64px;
      height: 64px;
      margin: 20px auto 14px;
      border-radius: 999px;
      display: grid;
      place-items: center;
      background: ${accentSoft};
      color: ${accent};
      font-size: 30px;
      font-weight: 800;
    }
    h1 { margin: 0; text-align: center; font-size: 22px; color: ${accent}; }
    p { margin: 10px 0 0; text-align: center; color: #66766B; line-height: 1.55; font-size: 14px; }
    .details {
      margin-top: 20px;
      padding: 14px;
      border-radius: 12px;
      background: #F6F8F4;
      display: grid;
      gap: 8px;
      font-size: 13px;
    }
    .row { display: flex; justify-content: space-between; gap: 12px; }
    .label { color: #66766B; }
    .value { font-weight: 700; text-align: right; word-break: break-word; }
    .actions { display: grid; gap: 10px; margin-top: 22px; }
    .button {
      display: block;
      padding: 13px 16px;
      border-radius: 10px;
      text-align: center;
      text-decoration: none;
      font-weight: 800;
      font-size: 14px;
      background: #0B6B3A;
      color: #fff;
    }
    .button.secondary { background: #E7F4EC; color: #0B6B3A; }
    .hint { margin-top: 16px; font-size: 11px; color: #66766B; text-align: center; }
  </style>
</head>
<body>
  <main class="card">
    <div class="brand">MIKEY BUS</div>
    <div class="icon">${success ? '✓' : '!'}</div>
    <h1>${escapeHtml(title)}</h1>
    <p>${escapeHtml(message)}</p>
    <div class="details">
      <div class="row"><span class="label">Mã đơn</span><span class="value">${escapeHtml(orderCode || bookingId || '--')}</span></div>
      <div class="row"><span class="label">Mã phản hồi</span><span class="value">${escapeHtml(result.rsp_code)}</span></div>
      <div class="row"><span class="label">Trạng thái đơn</span><span class="value">${escapeHtml(result.trang_thai_don ?? '--')}</span></div>
    </div>
    <div class="actions">
      <a class="button" href="${escapeHtml(deepLink)}">Mở ứng dụng Mikey Bus</a>
      <a class="button secondary" href="${escapeHtml(webUrl)}">Về trang kết quả</a>
    </div>
    <div class="hint">Mã QR vé sẽ hiển thị trong mục Vé của tôi sau khi thanh toán thành công.</div>
  </main>
  <script>
    (function () {
      var payload = ${bridgePayload};
      if (window.ReactNativeWebView && window.ReactNativeWebView.postMessage) {
        window.ReactNativeWebView.postMessage(JSON.stringify(payload));
      }
    })();
  </script>
</body>
</html>`;
}
