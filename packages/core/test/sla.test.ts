// SPDX-License-Identifier: AGPL-3.0-or-later

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Calendar } from '../src/index.ts';
import { DEFAULT_CALENDAR, addBusinessMinutes, businessMinutesBetween, evaluateSla } from '../src/index.ts';

const cal: Calendar = { ...DEFAULT_CALENDAR, start: '08:00', end: '18:00', timezone: 'Europe/Amsterdam' };
const iso = (d: Date) => d.toISOString();

test('24x7 telt gewoon minuten op', async () => {
  const start = new Date('2026-11-28T23:30:00Z');
  assert.equal(iso(addBusinessMinutes(start, 90, { ...cal, mode: '24x7' })), '2026-11-29T01:00:00.000Z');
  assert.equal(businessMinutesBetween(start, new Date('2026-11-29T01:00:00Z'), { ...cal, mode: '24x7' }), 90);
});

test('Kantooruren lopen door over het weekend heen', async () => {
  // Vrijdag 27 november 2026, 17:00 in Amsterdam (CET, UTC+1)
  const start = new Date('2026-11-27T16:00:00Z');
  assert.equal(iso(addBusinessMinutes(start, 120, cal)), '2026-11-30T08:00:00.000Z'); // maandag 09:00 lokaal
  assert.equal(businessMinutesBetween(start, new Date('2026-11-30T08:00:00Z'), cal), 120);
});

test('Start buiten kantoortijd begint bij de volgende werkdag', async () => {
  const saturday = new Date('2026-11-28T09:00:00Z');
  assert.equal(iso(addBusinessMinutes(saturday, 60, cal)), '2026-11-30T08:00:00.000Z'); // maandag 09:00 lokaal
  const early = new Date('2026-11-30T05:00:00Z'); // maandag 06:00 lokaal
  assert.equal(iso(addBusinessMinutes(early, 30, cal)), '2026-11-30T07:30:00.000Z'); // 08:30 lokaal
});

test('Zomertijd wordt correct verwerkt', async () => {
  // Vrijdag 27 maart 2026 17:00 CET; zondag 29 maart gaat de klok vooruit (CEST, UTC+2)
  const start = new Date('2026-03-27T16:00:00Z');
  assert.equal(iso(addBusinessMinutes(start, 120, cal)), '2026-03-30T07:00:00.000Z'); // maandag 09:00 CEST
});

test('Feestdagen tellen niet mee', async () => {
  const xmas = { ...cal, holidays: ['2026-12-25'] };
  const start = new Date('2026-12-24T16:00:00Z'); // donderdag 17:00 lokaal
  assert.equal(iso(addBusinessMinutes(start, 120, xmas)), '2026-12-28T08:00:00.000Z'); // maandag 09:00
});

test('SLA-status: op schema, bijna verlopen, verlopen, gehaald, niet gehaald, gepauzeerd', async () => {
  const start = new Date('2026-11-30T08:00:00Z'); // maandag 09:00 lokaal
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
