'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const T = require('../server/trading');
const { setup } = require('./helpers');

test('market buy debits cash and creates a position', async () => {
  const { db, prices, cfg, userId } = setup();
  const o = await T.placeOrder(db, prices, cfg, userId, { symbol: 'TCS.NS', side: 'BUY', qty: 10 });
  assert.equal(o.status, 'FILLED'); assert.equal(o.fill_paise, 10000);
  const p = await T.portfolio(db, prices, cfg, userId);
  assert.equal(p.cash, 1000000 - 1000); assert.equal(p.positions[0].qty, 10); assert.equal(p.totalPnl, 0);
});

test('average cost and realized P/L on partial sell', async () => {
  const { db, prices, cfg, userId, table } = setup();
  await T.placeOrder(db, prices, cfg, userId, { symbol: 'TCS.NS', side: 'BUY', qty: 10 });  // 100
  table['TCS.NS'] = 120;
  await T.placeOrder(db, prices, cfg, userId, { symbol: 'TCS.NS', side: 'BUY', qty: 10 });  // 120
  table['TCS.NS'] = 130;
  const s = await T.placeOrder(db, prices, cfg, userId, { symbol: 'TCS.NS', side: 'SELL', qty: 5 });
  assert.equal(s.realized_paise, 5 * 13000 - 5 * 11000); // avg cost 110
  const p = await T.portfolio(db, prices, cfg, userId);
  assert.equal(p.positions[0].qty, 15); assert.equal(p.positions[0].avgPrice, 110); assert.equal(p.realizedPnl, 100);
});

test('rejects buying more than cash and selling more than held', async () => {
  const { db, prices, cfg, userId } = setup();
  await assert.rejects(T.placeOrder(db, prices, cfg, userId, { symbol: 'TCS.NS', side: 'BUY', qty: 100001 }), /Insufficient cash/);
  await assert.rejects(T.placeOrder(db, prices, cfg, userId, { symbol: 'TCS.NS', side: 'SELL', qty: 1 }), /Not enough shares/);
});

test('input validation', async () => {
  const { db, prices, cfg, userId } = setup();
  for (const bad of [
    { symbol: 'TCS', side: 'BUY', qty: 1 }, { symbol: 'TCS.NS', side: 'HOLD', qty: 1 },
    { symbol: 'TCS.NS', side: 'BUY', qty: 0 }, { symbol: 'TCS.NS', side: 'BUY', qty: 1.5 },
    { symbol: 'TCS.NS', side: 'BUY', qty: 1, type: 'LIMIT' }, { symbol: 'TCS.NS', side: 'BUY', qty: '1' },
  ]) await assert.rejects(T.placeOrder(db, prices, cfg, userId, bad), { status: 400 });
});

test('unknown symbol has no price and is rejected', async () => {
  const { db, prices, cfg, userId } = setup();
  await assert.rejects(T.placeOrder(db, prices, cfg, userId, { symbol: 'NOPE.NS', side: 'BUY', qty: 1 }), { status: 422 });
});

test('limit buy rests, reserves cash, then fills when price drops', async () => {
  const { db, prices, cfg, userId, table } = setup();
  const o = await T.placeOrder(db, prices, cfg, userId, { symbol: 'TCS.NS', side: 'BUY', qty: 10, type: 'LIMIT', limitPrice: 90 });
  assert.equal(o.status, 'OPEN');
  assert.equal((await T.portfolio(db, prices, cfg, userId)).reservedCash, 900);
  assert.equal(await T.matchOpenOrders(db, prices, cfg), 0);
  table['TCS.NS'] = 89;
  assert.equal(await T.matchOpenOrders(db, prices, cfg), 1);
  const p = await T.portfolio(db, prices, cfg, userId);
  assert.equal(p.positions[0].qty, 10); assert.equal(p.cash, 1000000 - 890); assert.equal(p.reservedCash, 0);
});

test('marketable limit order fills immediately at market price', async () => {
  const { db, prices, cfg, userId } = setup();
  const o = await T.placeOrder(db, prices, cfg, userId, { symbol: 'TCS.NS', side: 'BUY', qty: 1, type: 'LIMIT', limitPrice: 105 });
  assert.equal(o.status, 'FILLED'); assert.equal(o.fill_paise, 10000);
});

test('open orders reserve cash and shares so they cannot be double-spent', async () => {
  const { db, prices, cfg, userId } = setup();
  await T.placeOrder(db, prices, cfg, userId, { symbol: 'TCS.NS', side: 'BUY', qty: 9000, type: 'LIMIT', limitPrice: 100 }); // marketable at 100, uses 9,00,000
  await T.placeOrder(db, prices, cfg, userId, { symbol: 'TCS.NS', side: 'SELL', qty: 9000, type: 'LIMIT', limitPrice: 150 }); // rests
  await assert.rejects(T.placeOrder(db, prices, cfg, userId, { symbol: 'TCS.NS', side: 'SELL', qty: 1 }), /Not enough shares/);
  await T.placeOrder(db, prices, cfg, userId, { symbol: 'INFY.NS', side: 'BUY', qty: 1000, type: 'LIMIT', limitPrice: 40 }); // rests, reserves 40,000
  await assert.rejects(T.placeOrder(db, prices, cfg, userId, { symbol: 'INFY.NS', side: 'BUY', qty: 1600, type: 'LIMIT', limitPrice: 40 }), /Insufficient cash/);
});

test('cancel releases the reservation and cannot be repeated or cross users', async () => {
  const { db, prices, cfg, userId } = setup();
  const o = await T.placeOrder(db, prices, cfg, userId, { symbol: 'TCS.NS', side: 'BUY', qty: 10, type: 'LIMIT', limitPrice: 50 });
  assert.throws(() => T.cancelOrder(db, userId + 99, o.id), { status: 404 });
  T.cancelOrder(db, userId, o.id);
  assert.equal((await T.portfolio(db, prices, cfg, userId)).reservedCash, 0);
  assert.throws(() => T.cancelOrder(db, userId, o.id), { status: 409 });
});

test('limit sell fills when price rises', async () => {
  const { db, prices, cfg, userId, table } = setup();
  await T.placeOrder(db, prices, cfg, userId, { symbol: 'TCS.NS', side: 'BUY', qty: 10 });
  await T.placeOrder(db, prices, cfg, userId, { symbol: 'TCS.NS', side: 'SELL', qty: 10, type: 'LIMIT', limitPrice: 110 });
  table['TCS.NS'] = 111;
  assert.equal(await T.matchOpenOrders(db, prices, cfg), 1);
  const p = await T.portfolio(db, prices, cfg, userId);
  assert.equal(p.positions.length, 0); assert.equal(p.realizedPnl, 110); assert.equal(p.cash, 1000000 + 110);
});

test('brokerage fee is charged on buys and sells', async () => {
  const { db, prices, cfg, userId, table } = setup(undefined, { feeBps: 10 }); // 0.10%
  await T.placeOrder(db, prices, cfg, userId, { symbol: 'TCS.NS', side: 'BUY', qty: 100 }); // value 10,000, fee 10
  assert.equal((await T.portfolio(db, prices, cfg, userId)).cash, 1000000 - 10010);
  table['TCS.NS'] = 110;
  const s = await T.placeOrder(db, prices, cfg, userId, { symbol: 'TCS.NS', side: 'SELL', qty: 100 }); // 11,000 - 11 fee
  assert.equal(s.realized_paise, 1100000 - 1100 - 1001000);
});

test('market-hours rule (IST Mon-Fri 09:15-15:30)', async () => {
  const mon = Date.UTC(2026, 11, 7, 4, 0); // Mon 7 Dec 2026 09:30 IST
  assert.equal(T.isMarketOpen(mon), true);
  assert.equal(T.isMarketOpen(Date.UTC(2026, 11, 7, 10, 30)), false); // 16:00 IST
  assert.equal(T.isMarketOpen(Date.UTC(2026, 11, 5, 4, 0)), false);   // Saturday
  const { db, prices, cfg, userId } = setup(undefined, { requireMarketOpen: true });
  await assert.rejects(T.placeOrder(db, prices, cfg, userId, { symbol: 'TCS.NS', side: 'BUY', qty: 1 }, Date.UTC(2026, 11, 5, 4, 0)), { status: 422 });
  const o = await T.placeOrder(db, prices, cfg, userId, { symbol: 'TCS.NS', side: 'BUY', qty: 1 }, mon);
  assert.equal(o.status, 'FILLED');
});

test('reset restores starting cash and clears holdings and orders', async () => {
  const { db, prices, cfg, userId } = setup();
  await T.placeOrder(db, prices, cfg, userId, { symbol: 'TCS.NS', side: 'BUY', qty: 5 });
  T.resetAccount(db, cfg, userId);
  const p = await T.portfolio(db, prices, cfg, userId);
  assert.equal(p.cash, 1000000); assert.equal(p.positions.length, 0); assert.equal(T.listOrders(db, userId).length, 0);
});
