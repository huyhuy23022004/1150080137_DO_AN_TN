import { useIsFocused } from '@react-navigation/native';
import { useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { ticketsApi } from '../api/endpoints/tickets';
import { getErrorMessage } from '../api/errors';
import type { Ticket } from '../types/ticket';
import { isTicketPollable } from '../utils/tickets';

interface UseTicketStatusPollingOptions {
  ticketId: string;
  ticket: Ticket | null;
  enabled?: boolean;
  intervalMs?: number;
  onUpdate: (ticket: Ticket) => void;
  onError?: (message: string) => void;
}

export function useTicketStatusPolling({
  ticketId,
  ticket,
  enabled = true,
  intervalMs = 3_000,
  onUpdate,
  onError,
}: UseTicketStatusPollingOptions): void {
  const isFocused = useIsFocused();
  const [appActive, setAppActive] = useState(AppState.currentState === 'active');
  const onUpdateRef = useRef(onUpdate);
  const onErrorRef = useRef(onError);

  useEffect(() => {
    onUpdateRef.current = onUpdate;
    onErrorRef.current = onError;
  }, [onError, onUpdate]);

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (status) => {
      setAppActive(status === 'active');
    });

    return () => {
      subscription.remove();
    };
  }, []);

  const pollable =
    enabled && Boolean(ticket) && isFocused && appActive && isTicketPollable(ticket as Ticket);

  useEffect(() => {
    if (!pollable) {
      return;
    }

    let cancelled = false;
    let inFlight = false;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const schedule = () => {
      if (cancelled || inFlight) {
        return;
      }

      timer = setTimeout(() => {
        void poll();
      }, intervalMs);
    };

    const poll = async () => {
      if (cancelled || inFlight) {
        return;
      }

      inFlight = true;
      let nextTicket: Ticket | null = null;

      try {
        nextTicket = await ticketsApi.getById(ticketId);

        if (!cancelled) {
          onUpdateRef.current(nextTicket);
        }
      } catch (error) {
        if (!cancelled) {
          onErrorRef.current?.(getErrorMessage(error));
        }
      } finally {
        inFlight = false;

        if (!cancelled && (!nextTicket || isTicketPollable(nextTicket))) {
          schedule();
        }
      }
    };

    schedule();

    return () => {
      cancelled = true;
      if (timer) {
        clearTimeout(timer);
      }
    };
  }, [appActive, enabled, intervalMs, isFocused, pollable, ticketId]);
}
