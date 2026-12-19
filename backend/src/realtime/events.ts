type Listener<T> = (event: T) => void;

export interface SeatHeldRealtimeEvent {
  hold_id?: string;
  ma_chuyen: number;
  danh_sach_ghe: string[];
  owner_ref: string;
  expires_at: string;
  ttl_seconds: number;
  extend_count: number;
  extensions_remaining: number;
  can_extend: boolean;
}

export interface SeatReleasedRealtimeEvent {
  hold_ids?: Record<string, string>;
  ma_chuyen: number;
  danh_sach_ghe: string[];
  owner_ref?: string;
  reason: 'RELEASED' | 'EXPIRED' | 'BOOKING_EXPIRED' | 'CANCELLED' | 'REFUND';
}

export interface SeatBookedRealtimeEvent {
  ma_chuyen: number;
  danh_sach_ghe: string[];
  ma_don_ve: string;
  owner_ref?: string;
  trang_thai_don: string;
}

const heldListeners = new Set<Listener<SeatHeldRealtimeEvent>>();
const releasedListeners = new Set<Listener<SeatReleasedRealtimeEvent>>();
const bookedListeners = new Set<Listener<SeatBookedRealtimeEvent>>();

function subscribe<T>(listeners: Set<Listener<T>>, listener: Listener<T>): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function emit<T>(listeners: Set<Listener<T>>, event: T): void {
  for (const listener of listeners) {
    listener(event);
  }
}

export function onSeatHeld(listener: Listener<SeatHeldRealtimeEvent>): () => void {
  return subscribe(heldListeners, listener);
}

export function onSeatReleased(listener: Listener<SeatReleasedRealtimeEvent>): () => void {
  return subscribe(releasedListeners, listener);
}

export function onSeatBooked(listener: Listener<SeatBookedRealtimeEvent>): () => void {
  return subscribe(bookedListeners, listener);
}

export function publishSeatHeld(event: SeatHeldRealtimeEvent): void {
  emit(heldListeners, event);
}

export function publishSeatReleased(event: SeatReleasedRealtimeEvent): void {
  emit(releasedListeners, event);
}

export function publishSeatBooked(event: SeatBookedRealtimeEvent): void {
  emit(bookedListeners, event);
}

type AccessListener = (userId: string) => Promise<void>;
const accessListeners = new Set<AccessListener>();

export function onAccessChanged(listener: AccessListener): () => void {
  accessListeners.add(listener);
  return () => accessListeners.delete(listener);
}

export async function publishAccessChanged(userId: string): Promise<void> {
  await Promise.all([...accessListeners].map((listener) => listener(userId)));
}
