// SPDX-License-Identifier: AGPL-3.0-or-later

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Calendar } from '../src/index.ts';
import { DEFAULT_CALENDAR, addBusinessMinutes, businessMinutesBetween, evaluateSla } from '../src/index.ts';

const cal: Calendar = { ...DEFAULT_CALENDAR, start: '08:00', end: '18:00', timezone: 'Europe/Amsterdam' };
const iso = (d: Date) => d.toISOString();

test('24x7 simply adds minutes', () => {
  const start = new Date('2026-11-28T23:30:00Z');
  assert.equal(iso(addBusinessMinutes(start, 90, { ...cal, mode: '24x7' })), '2026-11-29T01:00:00.000Z');
  assert.equal(businessMinutesBetween(start, new Date('2026-11-29T01:00:00Z'), { ...cal, mode: '24x7' }), 90);
});

test('Business hours continue across the weekend', () => {
  // Friday 27 November 2026, 17:00 in Amsterdam (CET, UTC+1)
  const start = new Date('2026-11-27T16:00:00Z');
  assert.equal(iso(addBusinessMinutes(start, 120, cal)), '2026-11-30T08:00:00.000Z'); // Monday 09:00 local
  assert.equal(businessMinutesBetween(start, new Date('2026-11-30T08:00:00Z'), cal), 120);
});

test('A start outside business hours begins on the next working day', () => {
  const saturday = new Date('2026-11-28T09:00:00Z');
  assert.equal(iso(addBusinessMinutes(saturday, 60, cal)), '2026-11-30T08:00:00.000Z'); // Monday 09:00 local
  const early = new Date('2026-11-30T05:00:00Z'); // Monday 06:00 local
  assert.equal(iso(addBusinessMinutes(early, 30, cal)), '2026-11-30T07:30:00.000Z'); // 08:30 local
});

test('Daylight saving time is handled correctly', () => {
  // Friday 27 March 2026 17:00 CET; on Sunday 29 March the clock goes forward (CEST, UTC+2)
  const start = new Date('2026-03-27T16:00:00Z');
  assert.equal(iso(addBusinessMinutes(start, 120, cal)), '2026-03-30T07:00:00.000Z'); // Monday 09:00 CEST
});

test('Holidays do not count', () => {
  const xmas = { ...cal, holidays: ['2026-12-25'] };
  const start = new Date('2026-12-24T16:00:00Z'); // Thursday 17:00 local
  assert.equal(iso(addBusinessMinutes(start, 120, xmas)), '2026-12-28T08:00:00.000Z'); // Monday 09:00
});

test('SLA status: on track, almost breached, breached, met, missed, paused', () => {
  const start = new Date('2026-11-30T08:00:00Z'); // Monday 09:00 local
  const target = 120;
  const due = addBusinessMinutes(start, target, cal);
  const base = { start, due, targetMinutes: target, completedAt: null, pausedAt: null, pausedMinutes: 0, calendar: cal, warnPercent: 75 };
  assert.equal(evaluateSla({ ...base, now: new Date('2026-11-30T08:30:00Z') }).status, 'ok');
  const warn = evaluateSla({ ...base, now: new Date('2026-11-30T09:40:00Z') });
  assert.equal(warn.status, 'warning');
  assert.equal(warn.remaining_minutes, 20);
  const late = evaluateSla({ ...base, now: new Date('2026-11-30T10:30:00Z') });
  assert.equal(late.status, 'breached');
  assert.equal(late.remaining_minutes, -30);
  assert.equal(evaluateSla({ ...base, now: new Date('2026-12-01T10:00:00Z'), completedAt: new Date('2026-11-30T09:00:00Z') }).status, 'met');
  assert.equal(evaluateSla({ ...base, now: new Date('2026-12-01T10:00:00Z'), completedAt: new Date('2026-11-30T11:00:00Z') }).status, 'missed');
  const paused = evaluateSla({ ...base, now: new Date('2026-11-30T15:00:00Z'), pausedAt: new Date('2026-11-30T09:00:00Z') });
  assert.equal(paused.status, 'paused');
  assert.equal(paused.remaining_minutes, 60);
  assert.equal(evaluateSla({ ...base, due: null, now: start }).status, 'none');
});
