// Testy časových razítek v logic.js. Spuštění: node --test tests/
import './setup.js';
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { later, clock, setClockSkew, applyCats, runRecurring } from '../logic.js';
import { entry, group } from './setup.js';

beforeEach(() => setClockSkew(0));
const DAY = 864e5;

test('clock: posun podle serveru', () => {
  setClockSkew(5000);
  assert.ok(Math.abs(clock() - Date.now() - 5000) < 50);
  setClockSkew(NaN);
  assert.ok(Math.abs(clock() - Date.now()) < 50);
});

test('later: nejméně o 1 ms víc než každé platné přepisované razítko, jinak teď', () => {
  const t = Date.now();
  assert.ok(later() >= t);
  assert.ok(later(t - DAY) >= t);
  assert.equal(later(t + 60000), t + 60001);
  assert.equal(later(t + 60000, t + 120000, undefined, null), t + 120001);
  // Víc než 10 min v budoucnosti = neplatné, nepočítá se.
  assert.ok(later(t + DAY) < t + DAY);
  assert.equal(later(t + DAY, t + 60000), t + 60001);
});

test('applyCats: přeřazený záznam dostane razítko novější než měl', () => {
  const g = group({ cats: [{ id: 'kino', e: '🎬', n: 'Kino', k: ['film'] }],
    entries: [entry('f', Date.now() + DAY, { title: 'Film', category: 'fun' })] });
  const out = applyCats(g, Date.now());
  assert.equal(out.entries[0].category, 'kino');
  assert.ok(out.entries[0].u > g.entries[0].u);
});

test("runRecurring: neplatné budoucí mu nahradí platným časem", () => {
  const future = Date.now() + DAY;
  const g = group({ mu: future, rec: [{ id: 'r1', kind: 'expense', title: 'Nájem', amount: 100, currency: 'CZK', rate: 1, paidBy: 'a',
    mode: 'equal', parts: { a: 1, b: 1 }, category: 'bills', every: 'month', day: 1, next: '2026-11-01' }] });
  const out = runRecurring(g, '2026-12-13');
  assert.ok(out.entries.length >= 1);
  assert.ok(out.mu <= Date.now() + 5, "neplatné budoucí mu se nepočítá");
});
