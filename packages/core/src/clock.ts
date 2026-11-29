/**
 * Clock abstraction.
 *
 * Code that cares about "now" (schedulers, token expiry, follow-up timers) takes a
 * Clock instead of calling `new Date()` directly. Production passes `systemClock`;
 * tests pass a `FakeClock` and move time forward by hand. This is how we test
 * "Sunday 20:00 IST" without waiting for Sunday.
 */

export interface Clock {
  now(): Date;
}

/** The real clock. */
export const systemClock: Clock = {
  now: () => new Date(),
};

/** A clock you control. Starts at the given time and only moves when told to. */
export class FakeClock implements Clock {
  private current: Date;

  constructor(start: Date | string = "2026-01-01T00:00:00Z") {
    this.current = new Date(start);
  }

  now(): Date {
    // Return a copy so callers cannot change our internal date by accident.
    return new Date(this.current);
  }

  set(time: Date | string): void {
    this.current = new Date(time);
  }

  advanceMs(ms: number): void {
    this.current = new Date(this.current.getTime() + ms);
  }

  advanceMinutes(minutes: number): void {
    this.advanceMs(minutes * 60_000);
  }
}

/** India Standard Time is a fixed UTC+05:30 offset (no daylight saving). */
export const IST_OFFSET_MINUTES = 330;

/**
 * Format a UTC date as an IST wall-clock string, e.g. "2026-12-03 18:00".
 * Used in notifications and the dashboard so Ananya always sees local time.
 */
export function formatIst(date: Date): string {
  const shifted = new Date(date.getTime() + IST_OFFSET_MINUTES * 60_000);
  const iso = shifted.toISOString(); // e.g. 2026-12-03T18:00:00.000Z, but already shifted to IST
  return `${iso.slice(0, 10)} ${iso.slice(11, 16)}`;
}

/** Parse an IST wall-clock string ("2026-12-03 18:00") into a real UTC Date. */
export function parseIst(text: string): Date {
  const match = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2})$/.exec(text.trim());
  if (!match) {
    throw new Error(`Expected "YYYY-MM-DD HH:mm" in IST, got "${text}"`);
  }
  return new Date(`${match[1]}T${match[2]}:00+05:30`);
}
