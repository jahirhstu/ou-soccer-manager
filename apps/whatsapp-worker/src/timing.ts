/** Node timers use a monotonic clock; recheck wall time to handle sleep and clock corrections. */
export function scheduleDeadline(scheduledAt: string, fire: () => void, now: () => number = Date.now) {
  const target = Date.parse(scheduledAt);
  let cancelled = false;
  let timer: ReturnType<typeof setTimeout>;
  const wake = () => {
    if (cancelled) return;
    const remaining = target - now();
    if (remaining <= 0) { fire(); return; }
    timer = setTimeout(wake, Math.min(remaining, 250));
  };
  timer = setTimeout(wake, Math.max(0, Math.min(target - now(), 250)));
  return () => { cancelled = true; clearTimeout(timer); };
}

/** Backoff starts at failure, so time spent initializing cannot consume the delay. */
export class ConnectionRetry {
  private nextAt = Number.POSITIVE_INFINITY;
  private delay = 1000;
  failed(now: number) { this.nextAt = now + this.delay; this.delay = Math.min(this.delay * 2, 60000); }
  ready() { this.delay = 1000; this.nextAt = Number.POSITIVE_INFINITY; }
  take(now: number) {
    if (now < this.nextAt) return false;
    this.nextAt = Number.POSITIVE_INFINITY; return true;
  }
}

/** Anchor estimated server time to a monotonic clock so local time corrections cannot move deadlines. */
export class ServerClock {
  private anchor: { server: number; monotonic: number } | undefined;
  now = () => this.anchor ? this.anchor.server + performance.now() - this.anchor.monotonic : Date.now();
  observe(serverTime: string, startedAt: number, endedAt: number) {
    const server = Date.parse(serverTime);
    if (!Number.isFinite(server) || endedAt < startedAt) throw new Error('Invalid server clock sample');
    const roundTrip = endedAt - startedAt;
    this.anchor = { server: server + roundTrip / 2, monotonic: performance.now() };
    return { offset_ms: server - (startedAt + endedAt) / 2, round_trip_ms: roundTrip };
  }
}
