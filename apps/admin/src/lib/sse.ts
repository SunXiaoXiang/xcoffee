export type OrderStreamHandlers = {
  onEvent: (type: string, data: unknown) => void;
  onOpen?: () => void;
  onError?: () => void;
};

/** Connect to admin order SSE. Uses ?token= because EventSource cannot set Authorization. */
export function connectOrderStream(token: string, handlers: OrderStreamHandlers): () => void {
  const url = `/api/admin/orders/stream?token=${encodeURIComponent(token)}`;
  const es = new EventSource(url);

  const forward = (type: string) => (event: MessageEvent<string>) => {
    handlers.onEvent(type, parseSseData(event.data));
  };

  es.addEventListener('open', () => {
    handlers.onOpen?.();
  });

  for (const type of ['CONNECTED', 'HEARTBEAT', 'NEW_ORDER', 'ORDER_UPDATED', 'PRINT_STATUS_UPDATED'] as const) {
    es.addEventListener(type, forward(type) as EventListener);
  }

  // Fallback for unnamed messages
  es.onmessage = (event) => {
    handlers.onEvent('message', parseSseData(event.data));
  };

  es.onerror = () => {
    handlers.onError?.();
  };

  return () => {
    es.close();
  };
}

export function parseSseData(raw: string): unknown {
  if (!raw) return null;
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    return raw;
  }
}
