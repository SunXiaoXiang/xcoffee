export interface SseEventMessage {
  event: 'NEW_ORDER' | 'ORDER_UPDATED' | 'PRINT_STATUS_UPDATED';
  data: unknown;
}

type Listener = (msg: SseEventMessage) => void;

export class SseHub {
  private readonly listeners = new Map<string, Set<Listener>>();

  subscribe(storeId: string, listener: Listener): () => void {
    let set = this.listeners.get(storeId);
    if (!set) {
      set = new Set();
      this.listeners.set(storeId, set);
    }
    set.add(listener);
    return () => {
      set?.delete(listener);
      if (set && set.size === 0) {
        this.listeners.delete(storeId);
      }
    };
  }

  broadcast(storeId: string, event: SseEventMessage['event'], data: unknown): void {
    const set = this.listeners.get(storeId);
    if (!set) return;
    for (const listener of set) {
      try {
        listener({ event, data });
      } catch {
        // 单个客户端异常不影响其他吧台端推送
      }
    }
  }
}
