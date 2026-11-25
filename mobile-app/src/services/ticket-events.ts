export interface TicketCheckedInEvent {
  ma_chuyen: number;
  ma_ve: string;
}

type TicketCheckedInListener = (event: TicketCheckedInEvent) => void;

const listeners = new Set<TicketCheckedInListener>();

export function publishTicketCheckedIn(event: TicketCheckedInEvent): void {
  for (const listener of [...listeners]) {
    try {
      listener(event);
    } catch {
      continue;
    }
  }
}

export function subscribeTicketCheckedIn(listener: TicketCheckedInListener): () => void {
  listeners.add(listener);

  return () => {
    listeners.delete(listener);
  };
}
