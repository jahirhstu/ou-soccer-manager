/** Node timers use a monotonic clock; recheck wall time to handle sleep and clock corrections. */
export function scheduleDeadline(scheduledAt: string, fire: () => void) {
  const target = Date.parse(scheduledAt);
  let cancelled = false;
  let timer: ReturnType<typeof setTimeout>;
  const wake = () => {
    if (cancelled) return;
    const remaining = target - Date.now();
    if (remaining <= 0) { fire(); return; }
    timer = setTimeout(wake, Math.min(remaining, 250));
  };
  timer = setTimeout(wake, Math.max(0, Math.min(target - Date.now(), 250)));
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
