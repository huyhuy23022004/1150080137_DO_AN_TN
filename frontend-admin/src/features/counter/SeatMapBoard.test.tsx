import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { CounterSeat, CounterSeatMap } from '@/types/counter';
import { SeatMapBoard } from './SeatMapBoard';

function seat(code: string, position: number, overrides: Partial<CounterSeat> = {}): CounterSeat {
  return {
    ma_ghe: position, ky_hieu_ghe: code, tang: 1, hang: position, cot: 1,
    loai_cho: 'THUONG', trang_thai: 'TRONG', expires_at: null, ...overrides,
  };
}

function layout(ghe: CounterSeat[]): CounterSeatMap {
  return {
    ma_chuyen: 1, ma_xe: 1, bien_so_xe: 'DEMO', ma_loai_xe: 1, ten_loai_xe: 'Xe thử',
    tong_so_ghe: ghe.length, so_ghe_trong: ghe.filter(s => s.trang_thai === 'TRONG').length, ghe,
  };
}

describe('Sơ đồ tại quầy', () => {
  it('phân biệt hai lượt giữ và vẫn cho bỏ chọn khi chặn giữ mới', () => {
    const toggle = vi.fn();
    const mine = seat('A05', 2, { trang_thai: 'DANG_GIU', loai_cho: 'VIP' });
    const map = layout([seat('A04', 1, { trang_thai: 'DANG_GIU' }), mine, seat('A06', 3)]);
    render(<SeatMapBoard seatMap={map} selected={['A05']} blockNewHolds onToggle={toggle} />);
    const selected = screen.getByRole('button', { name: 'A05', pressed: true });
    expect(selected).toHaveAttribute('title', 'A05 - Đang chọn - VIP');
    expect(selected).not.toHaveClass('is-held');
    expect(screen.getByRole('button', { name: 'A04', pressed: false })).toBeDisabled();
    expect(screen.getByTitle('A04 - Đang giữ - THUONG')).toHaveClass('is-held');
    expect(screen.getByRole('button', { name: 'A06' })).toBeDisabled();
    fireEvent.click(selected);
    expect(toggle).toHaveBeenCalledExactlyOnceWith(mine);
  });

  it('giữ đúng tầng, ô trống và vị trí VIP dù dữ liệu đến không theo thứ tự', () => {
    const map = layout([
      seat('B01', 3, { tang: 2, hang: 1, trang_thai: 'DA_DAT' }),
      seat('A02', 2, { hang: 1, cot: 3, loai_cho: 'VIP' }), seat('A01', 1),
    ]);
    const { container } = render(<SeatMapBoard seatMap={map} selected={[]} onToggle={vi.fn()} />);
    const grids = container.querySelectorAll('.counter-seat-grid');
    expect(grids).toHaveLength(2);
    expect(grids.item(0).children).toHaveLength(3);
    expect(grids.item(0).children[0]).toHaveTextContent('A01');
    expect(grids.item(0).children[1]).toHaveClass('counter-seat-placeholder');
    expect(grids.item(0).children[2]).toHaveClass('is-vip');
    expect(grids.item(0).children[2]).toHaveTextContent('A02');
    expect(grids.item(1).children[0]).toBe(screen.getByTitle('B01 - Đã bán - THUONG'));
    expect(grids.item(1).children[0]).toBeDisabled();
  });
});
