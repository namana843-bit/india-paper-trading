'use strict';
const { openDb } = require('../server/db');
const { createPriceService } = require('../server/prices');
const auth = require('../server/auth');

const cfg = { startingCashPaise: 100000000, feeBps: 0, requireMarketOpen: false, allowRegistration: true };
// Fake price source so tests never touch the network.
function fakePrices(table) {
  const fetcher = async (s) => { if (!(s in table)) throw new Error('no price'); return { price: table[s], prev: table[s], time: 0 }; };
  return createPriceService({ fetcher, ttlMs: 0 });
}
function setup(table = { 'TCS.NS': 100, 'INFY.NS': 50 }, over = {}) {
  const db = openDb(':memory:');
  const c = { ...cfg, ...over };
  const prices = fakePrices(table);
  const { user } = auth.register(db, c, 'alice', 'password123');
  return { db, cfg: c, prices, table, userId: user.id };
}
module.exports = { setup, cfg, fakePrices };
