import { Space, Tag } from 'antd';
import { orderDisplayTags, orderPaymentTag, type OrderDisplayTag } from './order-status';
import type { BookingDetail, BookingListItem, PaymentStatus } from '@/types/booking';

type OrderSource =
  | BookingListItem
  | (Pick<BookingDetail, 'trang_thai_don' | 'tong_tien' | 'so_tien_hoan' | 'chi_tiet_ve'> & {
      so_ve_hieu_luc?: number;
    });

export function OrderStatusTags({ order }: { order: OrderSource }) {
  return (
    <Space direction="vertical" size={4}>
      {orderDisplayTags(order).map((tag) => (
        <Tag key={tag.key} color={tag.color}>
          {tag.label}
        </Tag>
      ))}
    </Space>
  );
}

export function OrderPaymentTag({
  order,
  fallbackStatus,
}: {
  order: OrderSource;
  fallbackStatus: PaymentStatus | null;
}) {
  const tag: OrderDisplayTag | null = orderPaymentTag(order, fallbackStatus);

  return tag ? <Tag color={tag.color}>{tag.label}</Tag> : null;
}
