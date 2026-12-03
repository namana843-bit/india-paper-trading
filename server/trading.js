'use strict';
// Order execution. Market orders fill at the latest price. Limit orders fill immediately if marketable,
// otherwise rest as OPEN (cash or shares are reserved) and are filled by matchOpenOrders().
const { tx } = require('./db');
const { HttpError } = require('./auth');
const { SYMBOL_RE } = require('./prices');

const toPaise = (rupees) => Math.round(rupees * 100);
const fromPaise = (p) => p / 100;
const feeFor = (cfg, valuePaise) => Math.round((valuePaise * cfg.feeBps) / 10000);

// NSE/BSE cash market hours: Mon-Fri 09:15-15:30 IST (holidays are not modelled).
function isMarketOpen(nowMs) {
  const ist = new Date(nowMs + 5.5 * 3600 * 1000);
  const day = ist.getUTCDay();
  const mins = ist.getUTCHours() * 60 + ist.getUTCMinutes();
  return day >= 1 && day <= 5 && mins >= 9 * 60 + 15 && mins < 15 * 60 + 30;
}

function reserved(db, userId) {
  const buys = db.prepare(`SELECT COALESCE(SUM(limit_paise * qty),0) AS v FROM orders
    WHERE user_id=? AND status='OPEN' AND side='BUY'`).get(userId).v;
  return buys;
}
function reservedShares(db, userId, symbol) {
  return db.prepare(`SELECT COALESCE(SUM(qty),0) AS v FROM orders
    WHERE user_id=? AND status='OPEN' AND side='SELL' AND symbol=?`).get(userId, symbol).v;
}

// Fill an order at pricePaise. Must run inside tx(). Returns the updated order row.
function fill(db, cfg, order, pricePaise, now) {
  const user = db.prepare('SELECT * FROM users WHERE id=?').get(order.user_id);
  const value = pricePaise * order.qty;
  const fee = feeFor(cfg, value);
  let realized = 0;
  if (order.side === 'BUY') {
    const need = value + fee;
    if (user.cash_paise < need) return reject(db, order, 'Insufficient cash', now);
    db.prepare('UPDATE users SET cash_paise = cash_paise - ? WHERE id=?').run(need, user.id);
    const pos = db.prepare('SELECT * FROM positions WHERE user_id=? AND symbol=?').get(user.id, order.symbol);
    if (pos) db.prepare('UPDATE positions SET qty = qty + ?, cost_paise = cost_paise + ? WHERE user_id=? AND symbol=?')
      .run(order.qty, need, user.id, order.symbol);
    else db.prepare('INSERT INTO positions(user_id,symbol,qty,cost_paise) VALUES (?,?,?,?)').run(user.id, order.symbol, order.qty, need);
  } else {
    const pos = db.prepare('SELECT * FROM positions WHERE user_id=? AND symbol=?').get(user.id, order.symbol);
    if (!pos || pos.qty < order.qty) return reject(db, order, 'Not enough shares', now);
    const costRemoved = Math.round((pos.cost_paise * order.qty) / pos.qty);
    realized = value - fee - costRemoved;
    db.prepare('UPDATE users SET cash_paise = cash_paise + ?, realized_paise = realized_paise + ? WHERE id=?')
      .run(value - fee, realized, user.id);
    if (pos.qty === order.qty) db.prepare('DELETE FROM positions WHERE user_id=? AND symbol=?').run(user.id, order.symbol);
    else db.prepare('UPDATE positions SET qty = qty - ?, cost_paise = cost_paise - ? WHERE user_id=? AND symbol=?')
      .run(order.qty, costRemoved, user.id, order.symbol);
  }
  db.prepare(`UPDATE orders SET status='FILLED', fill_paise=?, fee_paise=?, realized_paise=?, closed_at=? WHERE id=?`)
    .run(pricePaise, fee, realized, now, order.id);
  return getOrder(db, order.id);
}

function reject(db, order, reason, now) {
  db.prepare(`UPDATE orders SET status='REJECTED', reason=?, closed_at=? WHERE id=?`).run(reason, now, order.id);
  return getOrder(db, order.id);
}
const getOrder = (db, id) => db.prepare('SELECT * FROM orders WHERE id=?').get(id);

function validate(input) {
  const symbol = String(input.symbol || '').toUpperCase();
  const side = String(input.side || '').toUpperCase();
  const type = String(input.type || 'MARKET').toUpperCase();
  const qty = input.qty;
  if (!SYMBOL_RE.test(symbol)) throw new HttpError(400, 'Symbol must look like TCS.NS or RELIANCE.BO');
  if (side !== 'BUY' && side !== 'SELL') throw new HttpError(400, 'side must be BUY or SELL');
  if (type !== 'MARKET' && type !== 'LIMIT') throw new HttpError(400, 'type must be MARKET or LIMIT');
  if (!Number.isInteger(qty) || qty < 1 || qty > 1000000) throw new HttpError(400, 'qty must be a whole number from 1 to 1,000,000');
  let limit = null;
  if (type === 'LIMIT') {
    const lp = Number(input.limitPrice);
    if (!(lp > 0) || lp > 10000000) throw new HttpError(400, 'limitPrice must be a positive number');
    limit = toPaise(lp);
  }
  return { symbol, side, type, qty, limit };
}

async function placeOrder(db, prices, cfg, userId, input, now = Date.now()) {
  const o = validate(input);
  if (cfg.requireMarketOpen && !isMarketOpen(now)) throw new HttpError(422, 'Market is closed (Mon-Fri 09:15-15:30 IST)');
  let quote;
  try { quote = await prices.getQuote(o.symbol); }
  catch (e) { throw new HttpError(422, 'No price available for ' + o.symbol); }
  if (quote.ageMs > 120000) throw new HttpError(422, 'Price is too old to trade on, try again');
  const price = toPaise(quote.price);
  return tx(db, () => {
    const user = db.prepare('SELECT * FROM users WHERE id=?').get(userId);
    const marketable = o.type === 'MARKET' || (o.side === 'BUY' ? price <= o.limit : price >= o.limit);
    // Reservation checks for orders that will rest, and affordability for immediate fills.
    if (o.side === 'BUY') {
      const refPrice = marketable ? price : o.limit;
      const need = refPrice * o.qty + feeFor(cfg, refPrice * o.qty);
      const available = user.cash_paise - reserved(db, userId);
      if (available < need) throw new HttpError(422, 'Insufficient cash');
    } else {
      const pos = db.prepare('SELECT qty FROM positions WHERE user_id=? AND symbol=?').get(userId, o.symbol);
      const free = (pos ? pos.qty : 0) - reservedShares(db, userId, o.symbol);
      if (free < o.qty) throw new HttpError(422, 'Not enough shares');
    }
    const r = db.prepare(`INSERT INTO orders(user_id,symbol,side,qty,type,limit_paise,status,created_at) VALUES (?,?,?,?,?,?,'OPEN',?)`)
      .run(userId, o.symbol, o.side, o.qty, o.type, o.limit, now);
    const order = getOrder(db, Number(r.lastInsertRowid));
    return marketable ? fill(db, cfg, order, price, now) : order;
  });
}

function cancelOrder(db, userId, orderId, now = Date.now()) {
  return tx(db, () => {
    const o = db.prepare('SELECT * FROM orders WHERE id=? AND user_id=?').get(orderId, userId);
    if (!o) throw new HttpError(404, 'Order not found');
    if (o.status !== 'OPEN') throw new HttpError(409, 'Order is already ' + o.status);
    db.prepare(`UPDATE orders SET status='CANCELLED', closed_at=? WHERE id=?`).run(now, orderId);
    return getOrder(db, orderId);
  });
}

// Check every open limit order against the latest price. Called on a timer by the server.
async function matchOpenOrders(db, prices, cfg, now = Date.now()) {
  if (cfg.requireMarketOpen && !isMarketOpen(now)) return 0;
  const symbols = db.prepare(`SELECT DISTINCT symbol FROM orders WHERE status='OPEN'`).all().map((r) => r.symbol);
  if (!symbols.length) return 0;
  const quotes = await prices.getQuotes(symbols);
  let filled = 0;
  for (const s of symbols) {
    const q = quotes[s];
    if (!q || q.error || q.stale || !(q.price > 0)) continue;
    const price = toPaise(q.price);
    const open = db.prepare(`SELECT id FROM orders WHERE status='OPEN' AND symbol=? ORDER BY id`).all(s);
    for (const { id } of open) {
      tx(db, () => {
        const o = getOrder(db, id);
        if (o.status !== 'OPEN') return;
        const hit = o.type === 'MARKET' || (o.side === 'BUY' ? price <= o.limit_paise : price >= o.limit_paise);
        if (!hit) return;
        if (fill(db, cfg, o, price, now).status === 'FILLED') filled++;
      });
    }
  }
  return filled;
}

async function portfolio(db, prices, cfg, userId) {
  const user = db.prepare('SELECT * FROM users WHERE id=?').get(userId);
  const pos = db.prepare('SELECT symbol, qty, cost_paise FROM positions WHERE user_id=? ORDER BY symbol').all(userId);
  const quotes = await prices.getQuotes(pos.map((p) => p.symbol));
  let value = 0;
  const positions = pos.map((p) => {
    const q = quotes[p.symbol];
    const last = q && !q.error ? toPaise(q.price) : null;
    const mv = last === null ? p.cost_paise : last * p.qty; // no price: carry at cost
    value += mv;
    return {
      symbol: p.symbol, qty: p.qty, avgPrice: fromPaise(p.cost_paise / p.qty), lastPrice: last === null ? null : fromPaise(last),
      marketValue: fromPaise(mv), unrealizedPnl: fromPaise(mv - p.cost_paise), priceMissing: last === null,
    };
  });
  const total = user.cash_paise + value;
  return {
    cash: fromPaise(user.cash_paise), reservedCash: fromPaise(reserved(db, userId)), holdingsValue: fromPaise(value),
    totalValue: fromPaise(total), realizedPnl: fromPaise(user.realized_paise),
    totalPnl: fromPaise(total - cfg.startingCashPaise), positions,
  };
}

function listOrders(db, userId, status, limit = 100) {
  const rows = status
    ? db.prepare('SELECT * FROM orders WHERE user_id=? AND status=? ORDER BY id DESC LIMIT ?').all(userId, status, limit)
    : db.prepare('SELECT * FROM orders WHERE user_id=? ORDER BY id DESC LIMIT ?').all(userId, limit);
  return rows.map((o) => ({
    id: o.id, symbol: o.symbol, side: o.side, qty: o.qty, type: o.type,
    limitPrice: o.limit_paise === null ? null : fromPaise(o.limit_paise), status: o.status,
    fillPrice: o.fill_paise === null ? null : fromPaise(o.fill_paise), fee: fromPaise(o.fee_paise),
    realizedPnl: fromPaise(o.realized_paise), reason: o.reason, createdAt: o.created_at, closedAt: o.closed_at,
  }));
}

function resetAccount(db, cfg, userId) {
  tx(db, () => {
    db.prepare('DELETE FROM positions WHERE user_id=?').run(userId);
    db.prepare('DELETE FROM orders WHERE user_id=?').run(userId);
    db.prepare('UPDATE users SET cash_paise=?, realized_paise=0 WHERE id=?').run(cfg.startingCashPaise, userId);
  });
}

module.exports = { placeOrder, cancelOrder, matchOpenOrders, portfolio, listOrders, resetAccount, isMarketOpen, toPaise };
