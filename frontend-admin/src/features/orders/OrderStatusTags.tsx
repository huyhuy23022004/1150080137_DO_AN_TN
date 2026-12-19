import { Space, Tag } from 'antd';
import { orderDisplayTags, orderPaymentTag, type OrderDisplayTag } from './order-status';
import type { BookingDetail, BookingListItem, PaymentStatus } from '@/types/booking';

type OrderSource =
  | BookingListItem
  | (Pick<BookingDetail, 'trang_thai_don' | 'tong_tien' | 'so_tien_hoan' | 'chi_tiet_ve'> & {
      so_ve_hieu_luc?: number;
    });

export function OrderStatusTags({
  order,
  kind,
}: {
  order: OrderSource;
  kind?: 'order' | 'payment';
}) {
  const tags = orderDisplayTags(order).filter((tag) => !kind || tag.key === kind);
  if (!tags.length) return <span className="table-subtext">—</span>;

  return (
    <Space direction="vertical" size={4}>
      {tags.map((tag) => (
        <Tag key={tag.key} color={tag.color}>
          {tag.label}
        </Tag>
      ))}
    </Space>
  );
}

export function OrderPaymentTag({ fallbackStatus }: { fallbackStatus: PaymentStatus | null }) {
  const tag: OrderDisplayTag | null = orderPaymentTag(fallbackStatus);

  return tag ? <Tag color={tag.color}>{tag.label}</Tag> : null;
}
