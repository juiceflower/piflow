import type { SequencedEvent } from "@piflow/core";

export type EventSubscriber = (evt: SequencedEvent) => void;

/**
 * ResumableEventBus: Bounded ring buffer assigning monotonic sequence IDs so
 * SSE clients reconnecting with `Last-Event-ID` recover missed events cleanly.
 */
export class ResumableEventBus {
  private readonly capacity: number;
  private readonly buffer: SequencedEvent[] = [];
  private readonly subscribers = new Set<EventSubscriber>();
  private seq = 0;

  constructor(capacity = 500) {
    this.capacity = Math.max(16, capacity);
  }

  get latestSeq(): number {
    return this.seq;
  }

  publish(event: string, data: unknown): SequencedEvent {
    const item: SequencedEvent = {
      seq: ++this.seq,
      event,
      timestamp: new Date().toISOString(),
      data,
    };

    this.buffer.push(item);
    if (this.buffer.length > this.capacity) {
      this.buffer.shift();
    }

    for (const sub of this.subscribers) {
      try {
        sub(item);
      } catch {
        // Isolate broken subscriber
      }
    }
    return item;
  }

  replaySince(lastEventId: number): SequencedEvent[] {
    if (!Number.isFinite(lastEventId) || lastEventId < 0) return [];
    return this.buffer.filter((e) => e.seq > lastEventId);
  }

  subscribe(listener: EventSubscriber): () => void {
    this.subscribers.add(listener);
    return () => {
      this.subscribers.delete(listener);
    };
  }
}
