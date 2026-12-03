'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('../server/index');
const { openDb } = require('../server/db');
const { cfg, fakePrices } = require('./helpers');

async function boot() {
  const table = { 'TCS.NS': 100 };
  const app = createApp({ cfg: { ...cfg, port: 0, matchIntervalMs: 3600000 }, prices: fakePrices(table), db: openDb(':memory:') });
  const port = await app.start();
  const call = async (method, path, body, token) => {
    const r = await fetch('http://localhost:' + port + path, {
      method, headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: r.status, body: await r.json().catch(() => null) };
  };
  return { app, call, table };
}

test('API: full flow register -> buy -> portfolio -> limit order -> cancel -> sell', async () => {
  const { app, call } = await boot();
  try {
    assert.equal((await call('GET', '/api/portfolio')).status, 401);
    const reg = await call('POST', '/api/register', { username: 'frank', password: 'longenough1' });
    assert.equal(reg.status, 201); const t = reg.body.token;
    assert.equal((await call('POST', '/api/register', { username: 'frank', password: 'longenough1' })).status, 409);
    const buy = await call('POST', '/api/orders', { symbol: 'TCS.NS', side: 'BUY', qty: 10 }, t);
    assert.equal(buy.status, 201); assert.equal(buy.body.status, 'FILLED'); assert.equal(buy.body.fillPrice, 100);
    const pf = await call('GET', '/api/portfolio', null, t);
    assert.equal(pf.body.cash, 999000); assert.equal(pf.body.positions[0].symbol, 'TCS.NS');
    const lim = await call('POST', '/api/orders', { symbol: 'TCS.NS', side: 'SELL', qty: 5, type: 'LIMIT', limitPrice: 200 }, t);
    assert.equal(lim.body.status, 'OPEN');
    assert.equal((await call('DELETE', '/api/orders/' + lim.body.id, null, t)).status, 200);
    const sell = await call('POST', '/api/orders', { symbol: 'TCS.NS', side: 'SELL', qty: 10 }, t);
    assert.equal(sell.body.status, 'FILLED');
    assert.equal((await call('GET', '/api/orders', null, t)).body.length, 3);
    assert.equal((await call('POST', '/api/orders', { symbol: 'TCS.NS', side: 'BUY', qty: -1 }, t)).status, 400);
    const q = await call('GET', '/api/quotes?s=TCS.NS,BAD.NS', null, t);
    assert.equal(q.body['TCS.NS'].price, 100); assert.ok(q.body['BAD.NS'].error);
    assert.equal((await call('GET', '/api/quotes?s=nonsense', null, t)).status, 400);
    assert.equal((await call('PUT', '/api/watchlist', { symbols: ['TCS.NS', 'INFY.NS'] }, t)).status, 200);
    assert.deepEqual((await call('GET', '/api/watchlist', null, t)).body, ['TCS.NS', 'INFY.NS']);
  } finally { await app.stop(); }
});

test('API: users cannot see or cancel each other\'s orders', async () => {
  const { app, call } = await boot();
  try {
    const a = (await call('POST', '/api/register', { username: 'alice1', password: 'longenough1' })).body.token;
    const b = (await call('POST', '/api/register', { username: 'bob123', password: 'longenough1' })).body.token;
    const o = await call('POST', '/api/orders', { symbol: 'TCS.NS', side: 'BUY', qty: 1, type: 'LIMIT', limitPrice: 10 }, a);
    assert.equal((await call('DELETE', '/api/orders/' + o.body.id, null, b)).status, 404);
    assert.equal((await call('GET', '/api/orders', null, b)).body.length, 0);
  } finally { await app.stop(); }
});

test('API: static files are served and path traversal is blocked', async () => {
  const { app } = await boot();
  try {
    const port = app.server.address().port;
    assert.equal((await fetch(`http://localhost:${port}/`)).status, 200);
    assert.equal((await fetch(`http://localhost:${port}/symbols.js`)).status, 200);
    assert.equal((await fetch(`http://localhost:${port}/..%2fserver%2findex.js`)).status, 404);
  } finally { await app.stop(); }
});
