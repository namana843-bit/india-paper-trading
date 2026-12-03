'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { openDb } = require('../server/db');
const auth = require('../server/auth');
const { createPriceService } = require('../server/prices');
const { cfg } = require('./helpers');

test('register, login, token lookup, logout', () => {
  const db = openDb(':memory:');
  const r = auth.register(db, cfg, 'Bob_1', 'longenough1');
  assert.equal(auth.userFromToken(db, r.token).username, 'Bob_1');
  assert.equal(db.prepare('SELECT cash_paise FROM users').get().cash_paise, cfg.startingCashPaise);
  const l = auth.login(db, 'bob_1', 'longenough1'); // case-insensitive username
  assert.ok(auth.userFromToken(db, l.token));
  auth.logout(db, l.token);
  assert.equal(auth.userFromToken(db, l.token), null);
});

test('rejects duplicates, weak input and wrong passwords; password is not stored in clear', () => {
  const db = openDb(':memory:');
  auth.register(db, cfg, 'carol', 'longenough1');
  assert.throws(() => auth.register(db, cfg, 'CAROL', 'longenough1'), { status: 409 });
  assert.throws(() => auth.register(db, cfg, 'x', 'longenough1'), { status: 400 });
  assert.throws(() => auth.register(db, cfg, 'dave', 'short'), { status: 400 });
  assert.throws(() => auth.login(db, 'carol', 'wrongpass'), { status: 401 });
  assert.throws(() => auth.login(db, 'nobody', 'whatever1'), { status: 401 });
  const row = db.prepare('SELECT pass_hash FROM users').get();
  assert.ok(!row.pass_hash.includes('longenough1'));
});

test('expired sessions are not accepted', () => {
  const db = openDb(':memory:');
  const r = auth.register(db, cfg, 'erin', 'longenough1', 1000);
  assert.equal(auth.userFromToken(db, r.token, 1000 + 31 * 24 * 3600 * 1000), null);
});

test('price service caches, de-duplicates in-flight calls and limits concurrency', async () => {
  let calls = 0, active = 0, maxActive = 0, t = 0;
  const fetcher = async () => { calls++; active++; maxActive = Math.max(maxActive, active); await new Promise((r) => setTimeout(r, 10)); active--; return { price: 10, prev: 10, time: 0 }; };
  const svc = createPriceService({ fetcher, ttlMs: 1000, concurrency: 2, now: () => t });
  await Promise.all([svc.getQuote('A.NS'), svc.getQuote('A.NS'), svc.getQuote('A.NS')]);
  assert.equal(calls, 1);
  await svc.getQuote('A.NS'); assert.equal(calls, 1); // cached
  t = 2000; await svc.getQuote('A.NS'); assert.equal(calls, 2); // expired
  calls = 0; await svc.getQuotes(['B.NS', 'C.NS', 'D.NS', 'E.NS', 'F.NS']);
  assert.equal(calls, 5); assert.ok(maxActive <= 2);
});

test('price service serves a recent stale price when upstream fails, but not an old one', async () => {
  let fail = false, t = 0;
  const fetcher = async () => { if (fail) throw new Error('boom'); return { price: 5, prev: 5, time: 0 }; };
  const svc = createPriceService({ fetcher, ttlMs: 1000, maxStaleMs: 60000, now: () => t });
  await svc.getQuote('A.NS'); fail = true; t = 5000;
  const q = await svc.getQuote('A.NS'); assert.equal(q.stale, true);
  t = 100000; await assert.rejects(svc.getQuote('A.NS'));
  await assert.rejects(svc.getQuote('bad'), /bad symbol/);
});
