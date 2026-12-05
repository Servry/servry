// SPDX-License-Identifier: AGPL-3.0-or-later
// SLA calculations: business hours with a time zone (including daylight saving time), holidays and pausing.
// Deliberately separate, pure functions: reusable by every module (Case Management, later ITSM) and easy to test.

import type { Row } from './schema.ts';

export interface Calendar {
  mode: '24x7' | 'business';
  /** Start and end of the working day in local time, 'HH:MM'. */
  start: string;
  end: string;
  /** ISO weekdays: 1 = Monday … 7 = Sunday. */
  days: number[];
  timezone: string;
  /** Local dates 'YYYY-MM-DD' that are not working days. */
  holidays: string[];
}

export const DEFAULT_CALENDAR: Calendar = {
  mode: 'business',
  start: '08:00',
  end: '18:00',
  days: [1, 2, 3, 4, 5],
  timezone: 'Europe/Amsterdam',
  holidays: [],
};

const MIN = 60_000;
const formatters = new Map<string, Intl.DateTimeFormat>();

function formatter(tz: string): Intl.DateTimeFormat {
  let f = formatters.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      hourCycle: 'h23',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      second: 'numeric',
    });
    formatters.set(tz, f);
  }
  return f;
}

interface LocalParts {
  y: number;
  m: number;
  d: number;
  h: number;
  min: number;
}

function localParts(t: number, tz: string): LocalParts {
  const p: Record<string, number> = {};
  for (const part of formatter(tz).formatToParts(new Date(t))) {
    if (part.type !== 'literal') p[part.type] = Number(part.value);
  }
  return { y: p.year, m: p.month, d: p.day, h: p.hour === 24 ? 0 : p.hour, min: p.minute };
}

/** Difference between local time and UTC at time t, in milliseconds. */
function offsetAt(t: number, tz: string): number {
  const p = localParts(t, tz);
  const asUtc = Date.UTC(p.y, p.m - 1, p.d, p.h, p.min);
  return asUtc - Math.floor(t / MIN) * MIN;
}

/** Converts a local clock time in a time zone to a UTC instant. */
export function zonedToUtc(y: number, m: number, d: number, h: number, min: number, tz: string): number {
  const guess = Date.UTC(y, m - 1, d, h, min);
  let t = guess - offsetAt(guess, tz);
  const t2 = guess - offsetAt(t, tz);
  if (t2 !== t) t = t2;
  return t;
}

function parseHm(s: string): [number, number] {
  const m = /^(\d{1,2}):(\d{2})$/.exec(s);
  if (!m) throw new Error(`Invalid time '${s}', expected HH:MM`);
  return [Number(m[1]), Number(m[2])];
}

const pad = (n: number): string => String(n).padStart(2, '0');

interface Day {
  y: number;
  m: number;
  d: number;
}

function nextDay(day: Day): Day {
  const t = new Date(Date.UTC(day.y, day.m - 1, day.d + 1));
  return { y: t.getUTCFullYear(), m: t.getUTCMonth() + 1, d: t.getUTCDate() };
}

/** Working window of a local day as UTC instants, or null if it is not a working day. */
function windowFor(day: Day, cal: Calendar): [number, number] | null {
  const dow = new Date(Date.UTC(day.y, day.m - 1, day.d)).getUTCDay();
  const iso = dow === 0 ? 7 : dow;
  if (!cal.days.includes(iso)) return null;
  if (cal.holidays.includes(`${day.y}-${pad(day.m)}-${pad(day.d)}`)) return null;
  const [sh, sm] = parseHm(cal.start);
  const [eh, em] = parseHm(cal.end);
  const from = zonedToUtc(day.y, day.m, day.d, sh, sm, cal.timezone);
  const to = zonedToUtc(day.y, day.m, day.d, eh, em, cal.timezone);
  return to > from ? [from, to] : null;
}

const MAX_DAYS = 3700;

/** The instant that lies `minutes` working minutes after `start`. */
export function addBusinessMinutes(start: Date, minutes: number, cal: Calendar): Date {
  if (cal.mode === '24x7') return new Date(start.getTime() + minutes * MIN);
  let remaining = minutes * MIN;
  const s = start.getTime();
  const p = localParts(s, cal.timezone);
  let day: Day = { y: p.y, m: p.m, d: p.d };
  for (let i = 0; i < MAX_DAYS; i++) {
    const w = windowFor(day, cal);
    if (w) {
      const from = Math.max(w[0], s);
      if (w[1] > from) {
        const available = w[1] - from;
        if (remaining <= available) return new Date(from + remaining);
        remaining -= available;
      }
    }
    day = nextDay(day);
  }
  throw new Error('No working days found in the SLA calendar');
}

/** Number of working minutes between two instants (0 if b is before a). */
export function businessMinutesBetween(a: Date, b: Date, cal: Calendar): number {
  const s = a.getTime();
  const e = b.getTime();
  if (e <= s) return 0;
  if (cal.mode === '24x7') return Math.floor((e - s) / MIN);
  let total = 0;
  const p = localParts(s, cal.timezone);
  let day: Day = { y: p.y, m: p.m, d: p.d };
  for (let i = 0; i < MAX_DAYS; i++) {
    const w = windowFor(day, cal);
    if (w) {
      if (w[0] >= e) break;
      const from = Math.max(w[0], s);
      const to = Math.min(w[1], e);
      if (to > from) total += to - from;
    } else {
      // Also stop on non-working days as soon as we are past the end.
      if (zonedToUtc(day.y, day.m, day.d, 0, 0, cal.timezone) >= e) break;
    }
    day = nextDay(day);
  }
  return Math.floor(total / MIN);
}

export type SlaStatus = 'none' | 'ok' | 'warning' | 'breached' | 'met' | 'missed' | 'paused';

export interface SlaState {
  status: SlaStatus;
  /** Percentage of the target time used. */
  percent: number | null;
  due: string | null;
  /** Remaining working minutes (negative if the deadline has passed). */
  remaining_minutes: number | null;
  target_minutes: number | null;
}

export interface SlaInput {
  start: Date;
  due: Date | null;
  targetMinutes: number | null;
  completedAt: Date | null;
  pausedAt: Date | null;
  pausedMinutes: number;
  now: Date;
  calendar: Calendar;
  warnPercent: number;
}

export function evaluateSla(i: SlaInput): SlaState {
  if (!i.due || !i.targetMinutes) {
    return { status: 'none', percent: null, due: null, remaining_minutes: null, target_minutes: null };
  }
  const end = i.completedAt ?? i.pausedAt ?? i.now;
  const elapsed = Math.max(0, businessMinutesBetween(i.start, end, i.calendar) - i.pausedMinutes);
  const percent = Math.round((elapsed / i.targetMinutes) * 100);
  const base = { percent, due: i.due.toISOString(), target_minutes: i.targetMinutes };
  if (i.completedAt) {
    return { ...base, status: i.completedAt <= i.due ? 'met' : 'missed', remaining_minutes: null };
  }
  const remaining =
    i.now <= i.due ? businessMinutesBetween(i.now, i.due, i.calendar) : -businessMinutesBetween(i.due, i.now, i.calendar);
  if (i.pausedAt) return { ...base, status: 'paused', remaining_minutes: Math.max(0, i.targetMinutes - elapsed) };
  if (i.now > i.due) return { ...base, status: 'breached', remaining_minutes: remaining };
  return { ...base, status: percent >= i.warnPercent ? 'warning' : 'ok', remaining_minutes: remaining };
}

export interface SlaTargets {
  [priority: string]: { response?: number; resolution?: number };
}

/** Reads the calendar from an sla_policy record. */
export function calendarFromPolicy(p: Row | undefined): Calendar {
  if (!p) return DEFAULT_CALENDAR;
  return {
    mode: p.schedule === '24x7' ? '24x7' : 'business',
    start: p.business_start || DEFAULT_CALENDAR.start,
    end: p.business_end || DEFAULT_CALENDAR.end,
    days: Array.isArray(p.business_days) && p.business_days.length ? p.business_days.map(Number) : DEFAULT_CALENDAR.days,
    timezone: p.timezone || DEFAULT_CALENDAR.timezone,
    holidays: Array.isArray(p.holidays) ? p.holidays.map(String) : [],
  };
}

export function targetMinutes(p: Row | undefined, priority: unknown, kind: 'response' | 'resolution'): number | null {
  const targets = (p?.targets ?? {}) as SlaTargets;
  const t = targets[String(priority)]?.[kind];
  return typeof t === 'number' && t > 0 ? t : null;
}
