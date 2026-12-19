import { Alert, App, Button, Checkbox, Input, Modal, Space, Spin, Typography } from 'antd';
import { useEffect, useRef, useState } from 'react';
import { ApiError, getApiErrorMessage } from '@/api/http';
import { formatCurrency } from '@/lib/format';
import type { AdminUser } from '@/types/auth';
import type { BookingDetail, BookingTicket } from '@/types/booking';
import { useRefundBooking, type useBookingDetail } from './hooks';
import { refundSelection, refundSnapshot, unavailableReason } from './refund';

interface Props {
  id: string;
  user: AdminUser;
  query: ReturnType<typeof useBookingDetail>;
  onClose: () => void;
}

const emptyDraft = { ids: [] as string[], amount: '', reason: '', confirmed: false };
const changed = 'Dữ liệu đơn hoặc trạng thái vé đã thay đổi. Vui lòng tải lại và chọn lại vé.';
const seats = (tickets: BookingTicket[]) => tickets.map(t => t.ky_hieu_ghe).join(', ') || 'Không còn';

export function RefundModal({ id, user, query, onClose }: Props) {
  const { message } = App.useApp();
  const { mutateAsync, refresh } = useRefundBooking();
  const { data, refetch, isFetching, isError } = query;
  const { ma_chi_nhanh, ten_vai_tro } = user;
  const [draft, setDraft] = useState(emptyDraft);
  const [snapshot, setSnapshot] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [revision, setRevision] = useState(0);
  const busy = useRef(false);
  const mounted = useRef(false);

  useEffect(() => {
    mounted.current = true;
    let current = true;
    setDraft(emptyDraft);
    setError('');
    setSnapshot(null);
    void refetch({ throwOnError: true }).then(result => {
      if (!current) return;
      const version = result.data && refundSnapshot(result.data, id, { ma_chi_nhanh, ten_vai_tro });
      if (version) setSnapshot(version);
      else setError('Không thể xác minh đơn, mã vé hoặc điều kiện hoàn. Vui lòng kiểm tra lại.');
    }).catch(() => {
      if (current) setError('Không tải được chi tiết đơn để hoàn vé.');
    });
    return () => { current = false; mounted.current = false; };
  }, [id, ma_chi_nhanh, ten_vai_tro, refetch, revision]);

  const stale = !error && !saving && snapshot && (!data || isError || refundSnapshot(data, id, user) !== snapshot);
  useEffect(() => {
    // Sau refetch, React Query có thể vẫn hiển thị lỗi của lượt trước trong một nhịp.
    // Chỉ xóa vĩnh viễn bản nhập khi nhân viên đã bắt đầu thao tác.
    if (stale && draft !== emptyDraft) {
      setDraft(emptyDraft);
      setSnapshot(null);
      setError(changed);
    }
  }, [stale, draft]);
  const issue = error || (stale ? changed : '');
  const selection = data && snapshot && !issue ? refundSelection(data, draft.ids) : null;
  const amount = /^\d+$/.test(draft.amount) ? Number(draft.amount) : NaN;
  const reason = draft.reason.trim();
  const validReason = [...reason].length >= 5 && reason.length <= 500;
  const validAmount = selection && Number.isSafeInteger(amount) && amount > 0 && amount <= selection.limit;
  const ready = selection?.valid && validAmount && validReason && !isFetching && !saving;

  function choose(ids: string[]) {
    if (!data) return;
    const next = refundSelection(data, ids);
    setDraft({ ...draft, ids, confirmed: false, amount: next.valid ? String(next.limit) : '' });
  }

  async function submit() {
    if (!ready || !draft.confirmed || !data || !snapshot || busy.current) return;
    busy.current = true;
    setSaving(true);
    try {
      // Kiểm tra lại cả khi trang không chạy tác vụ cập nhật định kỳ.
      const fresh = await refetch({ throwOnError: true }).then(result => result.data, () => null);
      if (!mounted.current) return;
      if (!fresh || refundSnapshot(fresh, id, user) !== snapshot) {
        setError(fresh ? changed : 'Không thể kiểm tra lại đơn. Chưa gửi yêu cầu hoàn vé.');
        return;
      }
      const checked = refundSelection(fresh, draft.ids);
      if (!checked.valid || amount > checked.limit) {
        setError(changed);
        return;
      }
      const ids = checked.selected.map(t => t.ma_ve);
      let result: BookingDetail;
      try {
        result = await mutateAsync({
          id, input: { ly_do: reason, so_tien_hoan: amount, danh_sach_ma_ve: ids },
        });
        if (result?.ma_don_ve !== id || !Array.isArray(result.chi_tiet_ve) ||
            result.trang_thai_don !== (checked.remaining.length ? 'DA_THANH_TOAN' : 'DA_HUY') ||
            Number(result.tong_tien) !== Number(fresh.tong_tien) ||
            Number(result.so_tien_hoan) !== Number(fresh.so_tien_hoan) + amount ||
            result.chi_tiet_ve.length !== fresh.chi_tiet_ve.length ||
            !fresh.chi_tiet_ve.every(ticket => {
              const after = result.chi_tiet_ve.find(t => t.ma_ve === ticket.ma_ve);
              return after?.trang_thai_ve === (ids.includes(ticket.ma_ve) ? 'DA_HUY' : ticket.trang_thai_ve);
            })) {
          throw new Error('Phản hồi chưa xác định');
        }
      } catch (failure) {
        const rejected = failure instanceof ApiError && failure.status && failure.status < 500 &&
          failure.status !== 408;
        const notice = rejected ? getApiErrorMessage(failure) :
          'Chưa xác định kết quả hoàn vé. Hãy kiểm tra đơn trước khi thao tác lại.';
        const reloaded = await refresh(fresh, ids).catch(() => false);
        if (mounted.current) {
          setDraft(emptyDraft);
          setError(notice + (reloaded ? '' : ' Chưa tải lại được dữ liệu.'));
        }
        return;
      }
      const reloaded = await refresh(fresh, ids, result).catch(() => false);
      if (!mounted.current) return;
      if (reloaded) message.success('Đã hủy các vé đã chọn và ghi nhận số tiền hoàn.');
      else message.warning('Đã ghi nhận hoàn vé nhưng chưa tải lại đủ dữ liệu. Không gửi lại yêu cầu.');
      onClose();
    } finally {
      busy.current = false;
      if (mounted.current) setSaving(false);
    }
  }

  return (
    <Modal
      open
      title="Hủy vé & Hoàn tiền"
      width={570}
      styles={{ body: { maxHeight: '65vh', overflowY: 'auto', paddingRight: 6 } }}
      okText="Xác nhận hoàn tiền"
      cancelText="Hủy"
      okButtonProps={{ danger: true, disabled: !ready || !draft.confirmed }}
      cancelButtonProps={{ disabled: saving }}
      confirmLoading={saving}
      closable={!saving}
      onOk={() => void submit()}
      onCancel={() => { if (!busy.current) onClose(); }}
    >
      {saving ? <Spin aria-label="Đang xử lý hoàn vé" /> : issue ? (
        <Alert type="error" showIcon message={issue} action={
          <Button disabled={saving} onClick={() => setRevision(value => value + 1)}>Tải lại đơn</Button>
        } />
      ) : !selection || !data ? <Spin aria-label="Đang tải vé" /> : (
        <Space direction="vertical" size={12} style={{ width: '100%' }}>
          <strong>Đơn {data.ma_dinh_danh_don}</strong>
          <Checkbox
            disabled={saving || !selection.eligible.length}
            checked={selection.eligible.length > 0 && selection.selected.length === selection.eligible.length}
            indeterminate={selection.selected.length > 0 && selection.selected.length < selection.eligible.length}
            onChange={e => choose(e.target.checked ? selection.eligible.map(t => t.ma_ve) : [])}
          >
            Chọn tất cả vé đủ điều kiện ({selection.eligible.length})
          </Checkbox>
          <div style={{ maxHeight: 210, overflowY: 'auto' }}>
            {data.chi_tiet_ve.map(ticket => {
              const blocked = unavailableReason(ticket);
              return (
                <div key={ticket.ma_ve} style={{ paddingBlock: 5 }}>
                  <Checkbox
                    disabled={saving || Boolean(blocked)}
                    checked={draft.ids.includes(ticket.ma_ve)}
                    onChange={e => choose(e.target.checked
                      ? [...draft.ids, ticket.ma_ve] : draft.ids.filter(code => code !== ticket.ma_ve))}
                  >
                    <strong>{ticket.ky_hieu_ghe}</strong> · Vé {ticket.ma_ve} · {formatCurrency(ticket.gia_ve)}
                    <Typography.Text type="secondary"> · {blocked ?? 'Hiệu lực, chưa lên xe'}</Typography.Text>
                  </Checkbox>
                </div>
              );
            })}
          </div>
          {!selection.eligible.length && <Alert type="info" message="Không còn vé đủ điều kiện hoàn." />}
          <div>
            <div>{selection.selected.length ? `Hủy ${selection.selected.length} vé · ${seats(selection.selected)}` : 'Chưa chọn vé để hủy'}</div>
            <div>Còn hiệu lực · {seats(selection.remaining)}</div>
            <strong>Giá trị vé chọn · {formatCurrency(selection.total)}</strong>
          </div>
          <div>
            <label htmlFor="refund-amount">Số tiền đề nghị hoàn (đồng)</label>
            <Input
              id="refund-amount" inputMode="numeric" disabled={!selection.valid || saving}
              value={draft.amount} status={selection.valid && !validAmount ? 'error' : undefined}
              onChange={e => setDraft({ ...draft, amount: e.target.value, confirmed: false })}
            />
            {selection.valid && !validAmount && (
              <Typography.Text type="danger" role="alert">
                Nhập số nguyên dương tối đa {formatCurrency(selection.limit)}.
              </Typography.Text>
            )}
          </div>
          <div>
            <label htmlFor="refund-reason">Lý do hoàn tiền (5–500 ký tự)</label>
            <Input.TextArea
              id="refund-reason" rows={2} maxLength={500} disabled={saving}
              value={draft.reason} status={draft.reason && !validReason ? 'error' : undefined}
              onChange={e => setDraft({ ...draft, reason: e.target.value, confirmed: false })}
            />
          </div>
          {validAmount && amount < selection.total && (
            <Alert type="warning" showIcon message="Tiền hoàn thấp hơn giá vé. Tất cả vé đã chọn vẫn sẽ bị hủy." />
          )}
          <Typography.Text type="secondary">Kế toán chi tiền cho khách ngoài hệ thống.</Typography.Text>
          <Checkbox
            disabled={!ready} checked={draft.confirmed}
            onChange={e => setDraft({ ...draft, confirmed: e.target.checked })}
          >
            Tôi xác nhận {selection.valid && validAmount
              ? `hủy ${seats(selection.selected)} và ghi nhận hoàn ${formatCurrency(amount)}`
              : 'các vé và số tiền hoàn'}
          </Checkbox>
        </Space>
      )}
    </Modal>
  );
}
