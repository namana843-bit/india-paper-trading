let TOKEN = localStorage.getItem('ipt-token'), sel = null, wl = [], quotes = {}, pf = null, timer = null;
const $ = (id) => document.getElementById(id);
const inr = (n) => '₹' + Number(n).toLocaleString('en-IN', { maximumFractionDigits: 2 });
const label = (k) => k.replace('.NS', ' · NSE').replace('.BO', ' · BSE');
const NAME = {}; for (const [s, n, x] of SYMBOLS) NAME[s + '.' + x] = n;
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

async function api(method, path, body) {
  const r = await fetch(path, { method, headers: { 'content-type': 'application/json', ...(TOKEN ? { authorization: 'Bearer ' + TOKEN } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json().catch(() => ({}));
  if (r.status === 401 && TOKEN) { setToken(null); showAuth(); throw new Error('Please log in again'); }
  if (!r.ok) throw new Error(j.error || 'Request failed');
  return j;
}
function setToken(t) { TOKEN = t; t ? localStorage.setItem('ipt-token', t) : localStorage.removeItem('ipt-token'); }
function showAuth() { clearInterval(timer); $('auth').hidden = false; $('app').hidden = true; $('who').hidden = true; }

async function authenticate(kind) {
  try {
    const r = await api('POST', '/api/' + kind, { username: $('u').value.trim(), password: $('p').value });
    setToken(r.token); $('p').value = ''; $('autherr').textContent = ''; await start(r.user.username);
  } catch (e) { $('autherr').textContent = e.message; }
}
$('login').onclick = () => authenticate('login');
$('register').onclick = () => authenticate('register');
$('logout').onclick = async () => { try { await api('POST', '/api/logout'); } catch (e) {} setToken(null); showAuth(); };

async function start(name) {
  $('auth').hidden = true; $('app').hidden = false; $('who').hidden = false; $('uname').textContent = name;
  wl = await api('GET', '/api/watchlist');
  if (!wl.length) { wl = ['RELIANCE.NS', 'TCS.NS', 'HDFCBANK.NS', 'INFY.NS', 'ICICIBANK.NS', 'SBIN.NS', 'ITC.NS', 'BHARTIARTL.NS', 'LT.NS', 'TATASTEEL.NS']; await api('PUT', '/api/watchlist', { symbols: wl }); }
  if (!sel) sel = wl[0];
  await refresh(); clearInterval(timer); timer = setInterval(refresh, 30000);
}

async function refresh() {
  try {
    // Lazy: only the watchlist and the selected stock are priced (holdings are priced by the server).
    const need = [...new Set([...wl, sel].filter(Boolean))].slice(0, 25);
    const [q, p, open, hist] = await Promise.all([
      api('GET', '/api/quotes?s=' + encodeURIComponent(need.join(','))), api('GET', '/api/portfolio'),
      api('GET', '/api/orders?status=OPEN'), api('GET', '/api/orders'),
    ]);
    quotes = q; pf = p;
    const times = Object.values(q).map((x) => x.time || 0);
    $('status').textContent = 'Last trade time seen: ' + (Math.max(0, ...times) ? new Date(Math.max(...times) * 1000).toLocaleString() : 'n/a') + '. Refreshed ' + new Date().toLocaleTimeString() + '.';
    render(open, hist);
  } catch (e) { $('status').textContent = e.message; }
}

function render(open, hist) {
  $('cash').textContent = inr(pf.cash); $('hv').textContent = inr(pf.holdingsValue); $('tv').textContent = inr(pf.totalValue);
  $('pl').textContent = (pf.totalPnl >= 0 ? '+' : '') + inr(pf.totalPnl); $('pl').className = pf.totalPnl >= 0 ? 'up' : 'down';
  $('market').tBodies[0].innerHTML = wl.map((k) => {
    const q = quotes[k], ok = q && !q.error, d = ok ? (q.price - q.prev) / q.prev * 100 : null;
    return `<tr><td title="${esc(NAME[k] || '')}">${esc(k.split('.')[0])} <small>${k.endsWith('.BO') ? 'BSE' : 'NSE'}</small></td><td>${ok ? inr(q.price) : 'n/a'}</td><td class="${d >= 0 ? 'up' : 'down'}">${d === null ? '' : d.toFixed(2) + '%'}</td><td><button class="tiny" data-pick="${esc(k)}">Trade</button> <button class="tiny ghost" data-unwatch="${esc(k)}">x</button></td></tr>`;
  }).join('');
  $('hold').tBodies[0].innerHTML = pf.positions.map((p) => `<tr><td>${label(p.symbol)}</td><td>${p.qty}</td><td>${inr(p.avgPrice)}</td><td>${p.lastPrice === null ? 'n/a' : inr(p.lastPrice)}</td><td class="${p.unrealizedPnl >= 0 ? 'up' : 'down'}">${inr(p.unrealizedPnl)}</td></tr>`).join('') || '<tr><td colspan=5>No holdings yet</td></tr>';
  $('open').tBodies[0].innerHTML = open.map((o) => `<tr><td class="${o.side === 'BUY' ? 'up' : 'down'}">${o.side}</td><td>${label(o.symbol)}</td><td>${o.qty}</td><td>${inr(o.limitPrice)}</td><td><button class="tiny ghost" data-cancel="${o.id}">Cancel</button></td></tr>`).join('') || '<tr><td colspan=5>No open orders</td></tr>';
  $('hist').tBodies[0].innerHTML = hist.slice(0, 20).map((o) => `<tr><td>${new Date(o.createdAt).toLocaleString()}</td><td class="${o.side === 'BUY' ? 'up' : 'down'}">${o.side}</td><td>${label(o.symbol)}</td><td>${o.qty}</td><td>${o.fillPrice === null ? (o.limitPrice === null ? '-' : 'lmt ' + inr(o.limitPrice)) : inr(o.fillPrice)}</td><td>${o.status}${o.reason ? ' (' + esc(o.reason) + ')' : ''}</td></tr>`).join('') || '<tr><td colspan=6>No orders yet</td></tr>';
  $('selname').textContent = sel ? label(sel) + (NAME[sel] ? ' - ' + NAME[sel] : '') : 'Pick a stock';
  quote();
}
function quote() {
  const q = quotes[sel], n = +$('qty').value || 0;
  $('px').textContent = q && !q.error ? inr(q.price) : '-'; $('cost').textContent = q && !q.error ? inr(q.price * n) : '-';
  $('limrow').hidden = $('otype').value !== 'LIMIT';
}
async function trade(side) {
  if (!sel) return;
  const body = { symbol: sel, side, qty: Math.floor(+$('qty').value), type: $('otype').value };
  if (body.type === 'LIMIT') body.limitPrice = +$('lim').value;
  try {
    const o = await api('POST', '/api/orders', body);
    $('msg').textContent = o.status === 'FILLED' ? `${side} ${o.qty} ${label(o.symbol)} @ ${inr(o.fillPrice)} filled (virtual).` : `Limit order placed: ${side} ${o.qty} ${label(o.symbol)} at ${inr(o.limitPrice)}.`;
    await refresh();
  } catch (e) { $('msg').textContent = e.message; }
}
$('buy').onclick = () => trade('BUY'); $('sell').onclick = () => trade('SELL');
$('qty').oninput = quote; $('otype').onchange = quote;
$('reset').onclick = async () => { if (confirm('Reset your account to the starting cash? This deletes holdings and orders.')) { await api('POST', '/api/reset'); refresh(); } };
document.addEventListener('click', async (e) => {
  const t = e.target;
  if (t.dataset.pick) { sel = t.dataset.pick; await refresh(); $('qty').focus(); }
  if (t.dataset.unwatch) { wl = wl.filter((x) => x !== t.dataset.unwatch); await api('PUT', '/api/watchlist', { symbols: wl }); refresh(); }
  if (t.dataset.cancel) { try { await api('DELETE', '/api/orders/' + t.dataset.cancel); } catch (er) { $('msg').textContent = er.message; } refresh(); }
  if (t.dataset.watch) { const k = t.dataset.watch; if (!wl.includes(k)) { wl.push(k); await api('PUT', '/api/watchlist', { symbols: wl }); } sel = k; $('results').innerHTML = ''; $('search').value = ''; await refresh(); if (t.dataset.go) $('qty').focus(); }
});
$('search').oninput = () => {
  const v = $('search').value.trim().toLowerCase(); if (v.length < 2) { $('results').innerHTML = ''; return; }
  const out = []; for (const [s, n, x] of SYMBOLS) { if (s.toLowerCase().includes(v) || n.toLowerCase().includes(v)) { out.push([s, n, x]); if (out.length >= 30) break; } }
  $('results').innerHTML = out.map(([s, n, x]) => `<li><span>${esc(s)} <small>${x === 'NS' ? 'NSE' : 'BSE'}</small> ${esc(n)}</span><span><button class="tiny" data-watch="${esc(s + '.' + x)}">Watch</button> <button class="tiny" data-watch="${esc(s + '.' + x)}" data-go="1">Trade</button></span></li>`).join('') || '<li>No match</li>';
};
$('count').textContent = SYMBOLS.length.toLocaleString('en-IN');
(async () => { if (!TOKEN) return showAuth(); try { const me = await api('GET', '/api/me'); await start(me.username); } catch (e) { showAuth(); } })();
