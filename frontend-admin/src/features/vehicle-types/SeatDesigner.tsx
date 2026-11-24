import { App, Button, InputNumber, Segmented, Select, Space, Tag, Typography } from 'antd';
import { useState } from 'react';
import type { SeatInput, SeatType } from '@/types/vehicle-type';
import {
  addSeatAt,
  createPresetSeats,
  maxOf,
  relabelSeats,
  removeSeatAt,
  SEAT_PRESETS,
  sortSeats,
} from './seat-layout';

interface SeatDesignerProps {
  seats: SeatInput[];
  soTang: number;
  disabled?: boolean;
  onChange: (seats: SeatInput[]) => void;
  onFloorCountChange?: (soTang: number) => void;
}

export function SeatDesigner({
  seats,
  soTang,
  disabled,
  onChange,
  onFloorCountChange,
}: SeatDesignerProps) {
  const { message, modal } = App.useApp();
  const firstFloorSeats = seats.filter((seat) => seat.tang === 1);
  const [activeFloor, setActiveFloor] = useState(1);
  const [rows, setRows] = useState(() => maxOf(firstFloorSeats, 'hang', 4));
  const [cols, setCols] = useState(() => maxOf(firstFloorSeats, 'cot', 2));
  const [defaultType, setDefaultType] = useState<SeatType>('THUONG');

  const floor = Math.min(activeFloor, soTang);
  const floorSeats = sortSeats(seats.filter((seat) => seat.tang === floor));
  const gridRows = Math.max(rows, maxOf(floorSeats, 'hang', 1));
  const gridColumns = Math.max(cols, maxOf(floorSeats, 'cot', 1));
  const seatByPosition = new Map(
    floorSeats.map((seat) => [`${seat.hang}:${seat.cot}`, seat] as const),
  );
  const vipCount = seats.filter((seat) => seat.loai_cho === 'VIP').length;

  function selectFloor(nextFloor: number): void {
    setActiveFloor(nextFloor);
    const nextSeats = seats.filter((seat) => seat.tang === nextFloor);
    setRows(maxOf(nextSeats, 'hang', 4));
    setCols(maxOf(nextSeats, 'cot', 2));
  }

  function toggleSeatType(code: string): void {
    if (disabled) {
      return;
    }

    onChange(
      seats.map((seat) =>
        seat.tang === floor && seat.ky_hieu_ghe === code
          ? { ...seat, loai_cho: seat.loai_cho === 'VIP' ? 'THUONG' : 'VIP' }
          : seat,
      ),
    );
  }

  function addSeat(hang: number, cot: number): void {
    if (disabled) {
      return;
    }

    if (seats.length >= 200) {
      message.error('Tổng số ghế không được vượt quá 200');
      return;
    }

    onChange(addSeatAt(seats, floor, hang, cot, defaultType));
  }

  function deleteSeat(seat: SeatInput): void {
    if (disabled) {
      return;
    }

    onChange(removeSeatAt(seats, floor, seat.ky_hieu_ghe));
  }

  function relabelAllSeats(): void {
    if (disabled || seats.length === 0) {
      return;
    }

    onChange(relabelSeats(seats));
    message.success('Đã đánh lại ký hiệu ghế liên tục');
  }

  async function applyPreset(presetId: string): Promise<void> {
    if (disabled) {
      return;
    }

    const preset = SEAT_PRESETS.find((item) => item.id === presetId);
    if (!preset) {
      return;
    }

    if (seats.length > 0) {
      const confirmed = await modal.confirm({
        title: `Áp dụng mẫu ${preset.label}?`,
        content: `Toàn bộ ${seats.length} ghế hiện có sẽ được thay thế bằng mẫu này.`,
        okText: 'Áp dụng',
        cancelText: 'Hủy',
        okButtonProps: { danger: true },
      });

      if (!confirmed) {
        return;
      }
    }

    setActiveFloor(1);
    setRows(preset.rows);
    setCols(preset.cols);
    setDefaultType('THUONG');
    onFloorCountChange?.(preset.soTang);
    onChange(createPresetSeats(preset));
    message.success(`Đã áp dụng mẫu ${preset.label}`);
  }

  async function generateFloor(): Promise<void> {
    if (disabled) {
      return;
    }

    const otherSeats = seats.filter((seat) => seat.tang !== floor);
    const total = otherSeats.length + rows * cols;

    if (rows < 1 || cols < 1) {
      message.error('Số hàng và số cột phải lớn hơn 0');
      return;
    }

    if (total > 200) {
      message.error('Tổng số ghế không được vượt quá 200');
      return;
    }

    if (floorSeats.length > 0) {
      const confirmed = await modal.confirm({
        title: `Tạo lại sơ đồ tầng ${floor}?`,
        content: `Toàn bộ ${floorSeats.length} ghế hiện có trên tầng ${floor} sẽ được thay thế.`,
        okText: 'Tạo lại',
        cancelText: 'Hủy',
        okButtonProps: { danger: true },
      });

      if (!confirmed) {
        return;
      }
    }

    const usedCodes = new Set(otherSeats.map((seat) => seat.ky_hieu_ghe));
    const prefix = String.fromCharCode(64 + floor);
    const generated: SeatInput[] = [];
    let index = 1;

    for (let row = 1; row <= rows; row += 1) {
      for (let col = 1; col <= cols; col += 1) {
        const code = `${prefix}${String(index).padStart(2, '0')}`;
        if (usedCodes.has(code)) {
          message.error(`Ký hiệu ghế ${code} đã tồn tại ở tầng khác`);
          return;
        }

        generated.push({
          ky_hieu_ghe: code,
          tang: floor,
          hang: row,
          cot: col,
          loai_cho: defaultType,
        });
        index += 1;
      }
    }

    onChange(sortSeats([...otherSeats, ...generated]));
    message.success(`Đã tạo ${generated.length} ghế cho tầng ${floor}`);
  }

  return (
    <div className="seat-designer">
      <Space wrap>
        <Segmented
          value={floor}
          disabled={disabled}
          options={Array.from({ length: soTang }, (_value, index) => ({
            value: index + 1,
            label: `Tầng ${index + 1}`,
          }))}
          onChange={(value) => selectFloor(Number(value))}
        />
        <Tag color="blue">{seats.length} ghế</Tag>
        <Tag color="orange">{vipCount} VIP</Tag>
      </Space>

      <div className="seat-floor-toolbar">
        <Select<string>
          placeholder="Mẫu sơ đồ nhanh"
          disabled={disabled}
          style={{ width: 290 }}
          value={undefined}
          onChange={(value) => void applyPreset(value)}
          options={SEAT_PRESETS.map((preset) => ({
            value: preset.id,
            label: preset.label,
          }))}
        />
        <Typography.Text type="secondary">Số hàng</Typography.Text>
        <InputNumber
          min={1}
          max={20}
          value={rows}
          disabled={disabled}
          onChange={(value) => setRows(value ?? 1)}
          style={{ width: 80 }}
        />
        <Typography.Text type="secondary">Số cột</Typography.Text>
        <InputNumber
          min={1}
          max={8}
          value={cols}
          disabled={disabled}
          onChange={(value) => setCols(value ?? 1)}
          style={{ width: 80 }}
        />
        <Select<SeatType>
          value={defaultType}
          disabled={disabled}
          style={{ width: 130 }}
          onChange={setDefaultType}
          options={[
            { value: 'THUONG', label: 'Ghế thường' },
            { value: 'VIP', label: 'Ghế VIP' },
          ]}
        />
        <Button type="primary" ghost disabled={disabled} onClick={() => void generateFloor()}>
          Tạo lưới tầng {floor}
        </Button>
        <Button disabled={disabled || seats.length === 0} onClick={relabelAllSeats}>
          Đánh lại ký hiệu
        </Button>
      </div>

      <Typography.Text type="secondary">
        Nhấn ghế để đổi Thường/VIP. Nhấn × để bỏ trống ô, nhấn ô trống để thêm ghế. Dùng “Đánh lại
        ký hiệu” để đánh số liên tục A01.., B01.. theo từng tầng.
      </Typography.Text>

      <div
        className="seat-grid"
        style={{
          gridTemplateColumns: `repeat(${gridColumns}, minmax(54px, 1fr))`,
          gridTemplateRows: `repeat(${gridRows}, 46px)`,
        }}
      >
        {Array.from({ length: gridRows }, (_rowValue, rowIndex) => {
          const hang = rowIndex + 1;

          return Array.from({ length: gridColumns }, (_colValue, colIndex) => {
            const cot = colIndex + 1;
            const seat = seatByPosition.get(`${hang}:${cot}`);
            const gridPosition = { gridRow: hang, gridColumn: cot };

            if (!seat) {
              return (
                <button
                  key={`empty-${hang}-${cot}`}
                  type="button"
                  disabled={disabled}
                  className="seat-button is-empty"
                  style={gridPosition}
                  aria-label={`Thêm ghế hàng ${hang} cột ${cot}`}
                  title={`Ô trống - hàng ${hang}, cột ${cot}`}
                  onClick={() => addSeat(hang, cot)}
                >
                  +
                </button>
              );
            }

            return (
              <div key={seat.ky_hieu_ghe} className="seat-cell" style={gridPosition}>
                <button
                  type="button"
                  disabled={disabled}
                  className={seat.loai_cho === 'VIP' ? 'seat-button is-vip' : 'seat-button'}
                  aria-label={`${seat.ky_hieu_ghe}${seat.loai_cho === 'VIP' ? ' VIP' : ''}`}
                  title={`${seat.ky_hieu_ghe} - ${
                    seat.loai_cho === 'VIP' ? 'VIP' : 'Thường'
                  } (hàng ${seat.hang}, cột ${seat.cot})`}
                  onClick={() => toggleSeatType(seat.ky_hieu_ghe)}
                >
                  <span>
                    {seat.ky_hieu_ghe}
                    {seat.loai_cho === 'VIP' ? ' ★' : ''}
                  </span>
                </button>
                <button
                  type="button"
                  disabled={disabled}
                  className="seat-remove"
                  aria-label={`Xóa ghế ${seat.ky_hieu_ghe}`}
                  title={`Bỏ trống ghế ${seat.ky_hieu_ghe}`}
                  onClick={() => deleteSeat(seat)}
                >
                  ×
                </button>
              </div>
            );
          });
        })}
      </div>
    </div>
  );
}

export function SeatMapPreview({ seats, soTang }: { seats: SeatInput[]; soTang: number }) {
  return (
    <Space direction="vertical" size={12} style={{ width: '100%' }}>
      {Array.from({ length: soTang }, (_value, index) => {
        const floor = index + 1;
        const floorSeats = sortSeats(seats.filter((seat) => seat.tang === floor));
        const rows = maxOf(floorSeats, 'hang', 1);
        const columns = maxOf(floorSeats, 'cot', 1);
        const seatByPosition = new Map(
          floorSeats.map((seat) => [`${seat.hang}:${seat.cot}`, seat] as const),
        );

        return (
          <div key={floor}>
            <Typography.Text strong>Tầng {floor}</Typography.Text>
            <div
              className="seat-grid"
              style={{
                marginTop: 8,
                gridTemplateColumns: `repeat(${columns}, minmax(44px, 1fr))`,
                gridTemplateRows: `repeat(${rows}, 38px)`,
              }}
            >
              {Array.from({ length: rows }, (_rowValue, rowIndex) => {
                const hang = rowIndex + 1;

                return Array.from({ length: columns }, (_colValue, colIndex) => {
                  const cot = colIndex + 1;
                  const seat = seatByPosition.get(`${hang}:${cot}`);
                  const gridPosition = { gridRow: hang, gridColumn: cot };

                  if (!seat) {
                    return (
                      <div
                        key={`empty-${floor}-${hang}-${cot}`}
                        className="seat-placeholder"
                        style={gridPosition}
                      />
                    );
                  }

                  return (
                    <div
                      key={seat.ky_hieu_ghe}
                      className={seat.loai_cho === 'VIP' ? 'seat-button is-vip' : 'seat-button'}
                      style={{ ...gridPosition, height: 38, minWidth: 44, cursor: 'default' }}
                    >
                      {seat.ky_hieu_ghe}
                    </div>
                  );
                });
              })}
            </div>
          </div>
        );
      })}
    </Space>
  );
}
