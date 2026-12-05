// SPDX-License-Identifier: AGPL-3.0-or-later

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MetricsRegistry } from '../src/index.ts';

test('Prometheus-tekstformaat: tellers, meters, histogrammen en escaping', async () => {
  const m = new MetricsRegistry();
  const c = m.counter('demo_requests_total', 'Verzoeken\nmet nieuwe regel', ['route']);
  c.inc({ route: '/a' });
  c.inc({ route: '/a' }, 2);
  c.inc({ route: 'quote"en\\slash' });
  m.gauge('demo_queue', 'Wachtrij').set(7);
  const h = m.histogram('demo_duration_seconds', 'Duur', ['route'], [0.1, 1]);
  h.observe(0.05, { route: '/a' });
  h.observe(0.5, { route: '/a' });
  h.observe(3, { route: '/a' });
  const text = (await m.render());

  assert.match(text, /^# HELP demo_requests_total Verzoeken\\nmet nieuwe regel$/m);
  assert.match(text, /^# TYPE demo_requests_total counter$/m);
  assert.match(text, /^demo_requests_total\{route="\/a"\} 3$/m);
  assert.match(text, /^demo_requests_total\{route="quote\\"en\\\\slash"\} 1$/m);
  assert.match(text, /^demo_queue 7$/m);
  // Histogrammen zijn cumulatief, met +Inf, _sum en _count.
  assert.match(text, /^demo_duration_seconds_bucket\{route="\/a",le="0.1"\} 1$/m);
  assert.match(text, /^demo_duration_seconds_bucket\{route="\/a",le="1"\} 2$/m);
  assert.match(text, /^demo_duration_seconds_bucket\{route="\/a",le="\+Inf"\} 3$/m);
  assert.match(text, /^demo_duration_seconds_sum\{route="\/a"\} 3.55$/m);
  assert.match(text, /^demo_duration_seconds_count\{route="\/a"\} 3$/m);
  assert.ok(text.endsWith('\n'));
});

test('Metrics bewaken hun eigen regels: labels, typen en falende collectors', async () => {
  const m = new MetricsRegistry();
  const c = m.counter('demo_total', 'Demo', ['kind']);
  assert.throws(() => c.inc({ onbekend: 'x' }), /kent geen label/);
  assert.throws(() => c.inc({}, -1), /alleen omhoog/);
  assert.throws(() => m.gauge('demo_total', 'Ander type'), /ander type/);
  assert.equal(m.counter('demo_total', 'Zelfde'), c, 'dezelfde naam en hetzelfde type geeft dezelfde teller');
  assert.throws(() => m.counter('1-ongeldig', 'x'), /Ongeldige metricnaam/);

  m.addCollector(() => {
    throw new Error('stuk');
  });
  m.addCollector(() => [{ name: 'demo_ok', help: 'Werkt', type: 'gauge', samples: [{ value: 1 }] }]);
  const original = console.error;
  console.error = () => undefined;
  try {
    const text = (await m.render());
    assert.match(text, /^demo_ok 1$/m, 'een falende collector houdt de rest niet tegen');
    assert.match(text, /^servry_metrics_collector_failures 1$/m);
  } finally {
    console.error = original;
  }
});
