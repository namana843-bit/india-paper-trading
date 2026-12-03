# India Paper Trading

Virtual (paper) trading for Indian stocks. Start with INR 10,00,000 of fake cash, search any listed stock, buy and sell, see holdings, profit/loss and order history. No real orders, no login, no database. Your account is saved in your browser (localStorage).

## Coverage (checked 3 Dec 2026)
- 7,245 symbol listings with live Yahoo prices: 2,641 NSE (all of NSE's equity list) + 4,604 BSE (of 5,112 on BSE's Dec 2 bhavcopy; 508 have no Yahoo price and are left out). 4,786 distinct companies by ISIN, many listed on both exchanges.
- Symbol lists come from official files: NSE `EQUITY_L.csv` (nsearchives.nseindia.com) and BSE Equity Bhavcopy (bseindia.com). They are static in `symbols.js`; re-download to refresh.
- Includes BSE debt/ETF-type series from the bhavcopy, not only company shares.

## Prices
Yahoo Finance public chart data (unofficial, free, no API key, may be delayed ~15 min). Browsers block Yahoo directly, so a tiny proxy is included: `server.js` (Node 18+, no dependencies) or `api/quote.js` (Vercel). Prices are fetched lazily: only for your watchlist, holdings and the selected stock, 4 at a time, cached 15-30 s, to stay within rate limits. Plain static hosting (GitHub Pages) cannot fetch prices.

## Run
- Local: `node server.js` then open http://localhost:3000
- Deploy: any Node host (Render, Railway, Fly, VPS) with `node server.js`, or Vercel.

Educational use only, not investment advice. Check Yahoo's terms before heavy use.
