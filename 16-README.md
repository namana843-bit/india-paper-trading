# India Paper Trading

Virtual (paper) trading for Indian stocks on NSE and BSE. Real accounts, a SQLite database, order execution (market and limit orders), a price service and a REST API, plus a web front end. No real orders are ever placed. Zero npm dependencies: it uses only what ships with Node 22.

## What it does
- **Accounts**: register and log in (passwords hashed with scrypt, session tokens stored hashed, 30-day expiry, login rate limit).
- **Portfolio per user** stored in SQLite: cash, positions with average cost, realized and unrealized P/L, order history, watchlist. Money is stored as integer paise, so no float rounding errors.
- **Order execution**: market orders fill at the latest price. Limit orders fill at once if the price already qualifies, otherwise they wait. A background matcher checks open limit orders every 30 s. Open buy orders reserve cash and open sell orders reserve shares, so nothing can be spent twice. Optional brokerage fee (`FEE_BPS`) and optional market-hours rule (`REQUIRE_MARKET_OPEN`, Mon-Fri 09:15-15:30 IST, holidays not modelled).
- **Price service**: Yahoo Finance public chart data (free, no key, unofficial, may be ~15 min delayed). Cached 15 s, duplicate requests merged, at most 4 upstream calls at a time, falls back to a price up to 10 min old if Yahoo fails. Prices are fetched lazily: only for the watchlist, holdings and selected stock.
- **Coverage** (checked 3 Dec 2026): 7,245 symbol listings with live prices, 2,641 NSE (all of NSE's equity list) and 4,604 BSE (of 5,112 on BSE's bhavcopy, the other 508 have no Yahoo price). About 4,786 distinct companies by ISIN. Symbol lists come from NSE `EQUITY_L.csv` and BSE's Equity Bhavcopy, saved in `public/symbols.js`. BSE includes some debt/ETF-type series.

## Run
Needs Node 22.5 or newer.
```
npm start          # http://localhost:3000
npm test           # 21 tests, no network needed
```
Symbols look like `TCS.NS` (NSE) or `RELIANCE.BO` (BSE).

## Deploy on your own platform
Any host that runs Node 22+ and keeps a disk works (VPS, Render, Railway, Fly.io, Docker).
- Start command: `node server/index.js` (or `npm start`)
- **Persistent disk**: mount a volume and set `DB_PATH` to a file on it, for example `/data/paper.db`. Without a persistent disk, accounts disappear on every redeploy.
- Put it behind HTTPS (your platform's proxy or Caddy/nginx). Tokens are sent in an Authorization header, so use HTTPS in production.
- Docker: `docker build -t paper . && docker run -p 3000:3000 -v paper-data:/data -e DB_PATH=/data/paper.db paper`
- Run a single instance (SQLite is a single-writer database).

| Variable | Default | Meaning |
|---|---|---|
| `PORT` | 3000 | HTTP port |
| `DB_PATH` | `./data/paper.db` | SQLite file |
| `STARTING_CASH` | 1000000 | Virtual cash per new account (INR) |
| `FEE_BPS` | 0 | Brokerage in basis points per trade |
| `REQUIRE_MARKET_OPEN` | false | `true` rejects orders outside 09:15-15:30 IST Mon-Fri |
| `ALLOW_REGISTRATION` | true | `false` closes sign-up |
| `MATCH_INTERVAL_MS` | 30000 | How often open limit orders are checked |

## API
All endpoints return JSON. Send `Authorization: Bearer <token>` after login.
- `POST /api/register`, `POST /api/login` with `{username, password}` returns `{token, user}`
- `POST /api/logout`, `GET /api/me`
- `GET /api/quotes?s=TCS.NS,INFY.NS` (up to 25 symbols)
- `GET /api/portfolio`
- `POST /api/orders` with `{symbol, side: "BUY"|"SELL", qty, type: "MARKET"|"LIMIT", limitPrice}`
- `GET /api/orders?status=OPEN|FILLED|CANCELLED|REJECTED`, `DELETE /api/orders/:id` (cancel)
- `GET /api/watchlist`, `PUT /api/watchlist` with `{symbols: [...]}`
- `POST /api/reset` resets your account, `GET /api/health`

## Layout
`server/` (db, auth, prices, trading, HTTP server), `public/` (front end and symbol list), `tests/` (node:test).

## Limits
Yahoo's endpoint is unofficial and can change or rate limit; check its terms before heavy use. Not investment advice, and paper results do not predict real trading (no slippage, no partial fills, no circuit limits, no holidays).
