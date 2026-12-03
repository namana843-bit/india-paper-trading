'use strict';
// Price service: Yahoo Finance public chart endpoint (unofficial, free, no key, may be ~15 min delayed).
// Cached, de-duplicated, and limited to a few concurrent upstream requests to respect rate limits.
const SYMBOL_RE = /^[A-Z0-9&_-]{1,25}\.(NS|BO)$/;

async function yahooFetch(symbol) {
  const url = 'https://query1.finance.yahoo.com/v8/finance/chart/' + encodeURIComponent(symbol) + '?interval=1d&range=1d';
  const res = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(8000) });
  if (!res.ok) throw new Error('upstream ' + res.status);
  const j = await res.json();
  const m = j && j.chart && j.chart.result && j.chart.result[0] && j.chart.result[0].meta;
  if (!m || !(m.regularMarketPrice > 0)) throw new Error('no price');
  return { price: m.regularMarketPrice, prev: m.chartPreviousClose || m.regularMarketPrice, time: m.regularMarketTime || 0 };
}

function createPriceService({ fetcher = yahooFetch, ttlMs = 15000, maxStaleMs = 10 * 60000, concurrency = 4, now = () => Date.now() } = {}) {
  const cache = new Map();    // symbol -> { q, at }
  const inflight = new Map(); // symbol -> Promise
  let active = 0; const waiting = [];

  const acquire = () => new Promise((res) => { if (active < concurrency) { active++; res(); } else waiting.push(res); });
  const release = () => { const n = waiting.shift(); if (n) n(); else active--; };

  async function getQuote(symbol) {
    if (!SYMBOL_RE.test(symbol)) throw new Error('bad symbol');
    const c = cache.get(symbol);
    if (c && now() - c.at < ttlMs) return { ...c.q, ageMs: now() - c.at };
    if (inflight.has(symbol)) return inflight.get(symbol);
    const p = (async () => {
      await acquire();
      try {
        const q = await fetcher(symbol);
        cache.set(symbol, { q, at: now() });
        return { ...q, ageMs: 0 };
      } catch (e) {
        // Serve a recent cached price if the upstream fails; never older than maxStaleMs.
        if (c && now() - c.at < maxStaleMs) return { ...c.q, ageMs: now() - c.at, stale: true };
        throw e;
      } finally { release(); }
    })();
    inflight.set(symbol, p);
    try { return await p; } finally { inflight.delete(symbol); }
  }

  async function getQuotes(symbols) {
    const out = {};
    await Promise.all([...new Set(symbols)].map(async (s) => {
      try { out[s] = await getQuote(s); } catch (e) { out[s] = { error: e.message }; }
    }));
    return out;
  }
  return { getQuote, getQuotes, SYMBOL_RE };
}

module.exports = { createPriceService, SYMBOL_RE };
