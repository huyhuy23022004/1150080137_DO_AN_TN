import type { ApiEnvelope } from '@/types/api';
import type { TicketQr } from '@/types/ticket';
import { http } from '../http';

export const ticketsApi = {
  async getQr(ticketId: string): Promise<TicketQr> {
    const response = await http.get<ApiEnvelope<TicketQr>>(`/tickets/${ticketId}/qr`);
    return response.data.data;
  },
};
