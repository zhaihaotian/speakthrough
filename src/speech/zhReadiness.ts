// Readiness of the Chinese help's Translator path, for Setup's progress row and the room.

import type { Unsubscribe, ZhReadiness } from '@/contracts';

export class ReadinessStore {
  private value: ZhReadiness = { state: 'idle' };
  private readonly listeners = new Set<(r: ZhReadiness) => void>();

  get(): ZhReadiness { return this.value; }

  set(next: ZhReadiness): void {
    const cur = this.value;
    if (cur.state === next.state) {
      if (next.state === 'downloading' && cur.state === 'downloading') {
        // Progress only goes forward; repeats are not news.
        if (next.fraction <= cur.fraction) return;
      } else if (next.state !== 'unavailable' || (cur.state === 'unavailable' && cur.reason === next.reason)) {
        return;
      }
    }
    this.value = next;
    for (const cb of [...this.listeners]) {
      try { cb(next); } catch (err) { console.error('[speech] readiness listener threw', err); }
    }
  }

  on(cb: (r: ZhReadiness) => void): Unsubscribe {
    this.listeners.add(cb);
    return () => { this.listeners.delete(cb); };
  }
}
