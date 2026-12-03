'use strict';
// Zero-dependency server (Node 22+): JSON API + static front end. Run: node server/index.js
const http = require('http');
const fs = require('fs');
const path = require('path');
const { openDb } = require('./db');
const auth = require('./auth');
const trading = require('./trading');
const { createPriceService, SYMBOL_RE } = require('./prices');
const { HttpError } = auth;

function loadConfig(env = process.env) {
  return {
    port: Number(env.PORT || 3000),
    dbPath: env.DB_PATH || path.join(__dirname, '..', 'data', 'paper.db'),
    startingCashPaise: Math.round(Number(env.STARTING_CASH || 1000000) * 100),
    feeBps: Number(env.FEE_BPS || 0),                       // brokerage in basis points, 0 = free
    requireMarketOpen: env.REQUIRE_MARKET_OPEN === 'true',  // true = reject orders outside 09:15-15:30 IST Mon-Fri
    allowRegistration: env.ALLOW_REGISTRATION !== 'false',
    matchIntervalMs: Number(env.MATCH_INTERVAL_MS || 30000),
  };
}

const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript' };
const PUBLIC = path.join(__dirname, '..', 'public');

function createApp({ cfg = loadConfig(), prices = createPriceService(), db = openDb(cfg.dbPath) } = {}) {
  const hits = new Map(); // simple per-IP rate limit for login/register
  const limited = (ip) => {
    const now = Date.now(); const h = (hits.get(ip) || []).filter((t) => now - t < 60000);
    h.push(now); hits.set(ip, h); return h.length > 10;
  };

  async function readJson(req) {
    let size = 0; const chunks = [];
    for await (const c of req) { size += c.length; if (size > 100000) throw new HttpError(413, 'Body too large'); chunks.push(c); }
    if (!chunks.length) return {};
    try { return JSON.parse(Buffer.concat(chunks).toString()); } catch { throw new HttpError(400, 'Invalid JSON'); }
  }

  async function api(req, res, url) {
    const m = req.method, p = url.pathname;
    const token = (req.headers.authorization || '').replace(/^Bearer /, '');
    const need = () => { const u = auth.userFromToken(db, token); if (!u) throw new HttpError(401, 'Not logged in'); return u; };
    const ok = (data, status = 200) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(data)); };

    if (m === 'GET' && p === '/api/health') return ok({ ok: true });
    if (m === 'POST' && (p === '/api/register' || p === '/api/login')) {
      if (limited(req.socket.remoteAddress)) throw new HttpError(429, 'Too many attempts, wait a minute');
      const b = await readJson(req);
      if (p === '/api/register') {
        if (!cfg.allowRegistration) throw new HttpError(403, 'Registration is closed');
        return ok(auth.register(db, cfg, b.username, b.password), 201);
      }
      return ok(auth.login(db, b.username, b.password));
    }
    if (m === 'POST' && p === '/api/logout') { need(); auth.logout(db, token); return ok({ ok: true }); }
    if (m === 'GET' && p === '/api/me') return ok(need());
    if (m === 'GET' && p === '/api/quotes') {
      need();
      const list = String(url.searchParams.get('s') || '').toUpperCase().split(',').filter(Boolean);
      if (!list.length || list.length > 25 || !list.every((s) => SYMBOL_RE.test(s))) throw new HttpError(400, 'Pass 1-25 symbols like TCS.NS');
      return ok(await prices.getQuotes(list));
    }
    if (m === 'GET' && p === '/api/portfolio') return ok(await trading.portfolio(db, prices, cfg, need().id));
    if (m === 'GET' && p === '/api/orders') return ok(trading.listOrders(db, need().id, url.searchParams.get('status') || null));
    if (m === 'POST' && p === '/api/orders') {
      const u = need(); const o = await trading.placeOrder(db, prices, cfg, u.id, await readJson(req));
      return ok(trading.listOrders(db, u.id).find((x) => x.id === o.id), 201);
    }
    const del = p.match(/^\/api\/orders\/(\d+)$/);
    if (m === 'DELETE' && del) { const u = need(); trading.cancelOrder(db, u.id, Number(del[1])); return ok({ ok: true }); }
    if (m === 'GET' && p === '/api/watchlist') {
      return ok(db.prepare('SELECT symbol FROM watchlist WHERE user_id=? ORDER BY rowid').all(need().id).map((r) => r.symbol));
    }
    if (m === 'PUT' && p === '/api/watchlist') {
      const u = need(); const b = await readJson(req);
      const syms = [...new Set((Array.isArray(b.symbols) ? b.symbols : []).map((s) => String(s).toUpperCase()))];
      if (syms.length > 200 || !syms.every((s) => SYMBOL_RE.test(s))) throw new HttpError(400, 'Up to 200 valid symbols');
      db.exec('BEGIN'); db.prepare('DELETE FROM watchlist WHERE user_id=?').run(u.id);
      for (const s of syms) db.prepare('INSERT INTO watchlist(user_id,symbol) VALUES (?,?)').run(u.id, s);
      db.exec('COMMIT'); return ok(syms);
    }
    if (m === 'POST' && p === '/api/reset') { trading.resetAccount(db, cfg, need().id); return ok({ ok: true }); }
    throw new HttpError(404, 'Not found');
  }

  function serveStatic(req, res, url) {
    const rel = url.pathname === '/' ? 'index.html' : decodeURIComponent(url.pathname).replace(/^\/+/, '');
    const file = path.resolve(PUBLIC, rel);
    if (!file.startsWith(PUBLIC + path.sep) || !MIME[path.extname(file)]) { res.writeHead(404); return res.end('Not found'); }
    fs.readFile(file, (e, d) => {
      if (e) { res.writeHead(404); return res.end('Not found'); }
      res.writeHead(200, { 'content-type': MIME[path.extname(file)] }); res.end(d);
    });
  }

  const server = http.createServer(async (req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    const url = new URL(req.url, 'http://x');
    if (!url.pathname.startsWith('/api/')) return serveStatic(req, res, url);
    try { await api(req, res, url); }
    catch (e) {
      const status = e instanceof HttpError ? e.status : 500;
      if (status === 500) console.error(e);
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: status === 500 ? 'Server error' : e.message }));
    }
  });

  let timer = null;
  const start = () => new Promise((resolve) => server.listen(cfg.port, () => {
    timer = setInterval(() => trading.matchOpenOrders(db, prices, cfg).catch((e) => console.error('matcher', e.message)), cfg.matchIntervalMs);
    resolve(server.address().port);
  }));
  const stop = () => new Promise((resolve) => { clearInterval(timer); server.close(() => { db.close(); resolve(); }); });
  return { server, db, cfg, prices, start, stop };
}

if (require.main === module) {
  const app = createApp();
  app.start().then((port) => console.log('Paper trading server on http://localhost:' + port));
}

module.exports = { createApp, loadConfig };
