import { publishTicketCheckedIn, subscribeTicketCheckedIn } from '../../src/services/ticket-events';

describe('ticket-events', () => {
  it('notifies subscribers after a successful QR check-in and cleans up on unsubscribe', () => {
    const listener = jest.fn();
    const unsubscribe = subscribeTicketCheckedIn(listener);

    publishTicketCheckedIn({ ma_chuyen: 267, ma_ve: '3172' });

    expect(listener).toHaveBeenCalledWith({ ma_chuyen: 267, ma_ve: '3172' });

    unsubscribe();
    publishTicketCheckedIn({ ma_chuyen: 267, ma_ve: '3173' });

    expect(listener).toHaveBeenCalledTimes(1);
  });
});
