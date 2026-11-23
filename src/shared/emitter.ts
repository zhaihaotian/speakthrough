// Minimal typed event emitter shared by speech, runner and session code.

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Handler = (...args: any[]) => void;

export class Emitter<Events extends { [K in keyof Events]: Handler }> {
  private handlers: { [K in keyof Events]?: Set<Events[K]> } = {};

  on<E extends keyof Events>(event: E, cb: Events[E]): () => void {
    const set = (this.handlers[event] ??= new Set<Events[E]>());
    set.add(cb);
    return () => { set.delete(cb); };
  }

  emit<E extends keyof Events>(event: E, ...args: Parameters<Events[E]>): void {
    const set = this.handlers[event];
    if (!set) return;
    for (const cb of [...set]) {
      try { cb(...args); } catch (err) { console.error(`[emitter] handler for ${String(event)} threw`, err); }
    }
  }

  clear(): void { this.handlers = {}; }
}
