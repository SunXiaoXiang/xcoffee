import { afterEach, describe, expect, it, vi } from 'vitest';
import { connectOrderStream, parseSseData } from '../src/lib/sse';

class FakeEventSource {
  static instances: FakeEventSource[] = [];
  url: string;
  closed = false;
  onmessage: ((event: MessageEvent<string>) => void) | null = null;
  onerror: (() => void) | null = null;
  private listeners = new Map<string, Set<(event: MessageEvent<string>) => void>>();

  constructor(url: string) {
    this.url = url;
    FakeEventSource.instances.push(this);
    queueMicrotask(() => this.emit('open', new MessageEvent('open')));
  }

  addEventListener(type: string, listener: EventListener) {
    const set = this.listeners.get(type) ?? new Set();
    set.add(listener as (event: MessageEvent<string>) => void);
    this.listeners.set(type, set);
  }

  emit(type: string, event: MessageEvent<string>) {
    for (const listener of this.listeners.get(type) ?? []) {
      listener(event);
    }
  }

  close() {
    this.closed = true;
  }
}

describe('sse client', () => {
  afterEach(() => {
    FakeEventSource.instances = [];
    vi.unstubAllGlobals();
  });

  it('parses JSON SSE payloads and falls back to raw text', () => {
    expect(parseSseData('{"orderId":"o1"}')).toEqual({ orderId: 'o1' });
    expect(parseSseData('not-json')).toBe('not-json');
  });

  it('connects with query token and forwards typed events', async () => {
    vi.stubGlobal('EventSource', FakeEventSource as unknown as typeof EventSource);
    const onEvent = vi.fn();
    const onOpen = vi.fn();
    const disconnect = connectOrderStream('jwt-token', { onEvent, onOpen });

    const es = FakeEventSource.instances[0]!;
    expect(es.url).toBe('/api/admin/orders/stream?token=jwt-token');
    await Promise.resolve();
    expect(onOpen).toHaveBeenCalledOnce();

    es.emit('NEW_ORDER', new MessageEvent('NEW_ORDER', { data: '{"pickupCode":"A003"}' }));
    expect(onEvent).toHaveBeenCalledWith('NEW_ORDER', { pickupCode: 'A003' });

    disconnect();
    expect(es.closed).toBe(true);
  });
});
