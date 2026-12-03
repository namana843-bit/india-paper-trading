'use strict';
// SQLite (built into Node 22+). All money is stored as integer paise (1 INR = 100 paise) to avoid float errors.
const { DatabaseSync } = require('node:sqlite');
const fs = require('fs');
const path = require('path');

function openDb(file) {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT NOT NULL UNIQUE COLLATE NOCASE,
      salt TEXT NOT NULL,
      pass_hash TEXT NOT NULL,
      cash_paise INTEGER NOT NULL,
      realized_paise INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      expires_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS positions (
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      symbol TEXT NOT NULL,
      qty INTEGER NOT NULL,
      cost_paise INTEGER NOT NULL,
      PRIMARY KEY (user_id, symbol)
    );
    CREATE TABLE IF NOT EXISTS orders (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      symbol TEXT NOT NULL,
      side TEXT NOT NULL CHECK (side IN ('BUY','SELL')),
      qty INTEGER NOT NULL CHECK (qty > 0),
      type TEXT NOT NULL CHECK (type IN ('MARKET','LIMIT')),
      limit_paise INTEGER,
      status TEXT NOT NULL CHECK (status IN ('OPEN','FILLED','CANCELLED','REJECTED')),
      fill_paise INTEGER,
      fee_paise INTEGER NOT NULL DEFAULT 0,
      realized_paise INTEGER NOT NULL DEFAULT 0,
      reason TEXT,
      created_at INTEGER NOT NULL,
      closed_at INTEGER
    );
    CREATE INDEX IF NOT EXISTS orders_user ON orders(user_id, id DESC);
    CREATE INDEX IF NOT EXISTS orders_open ON orders(status, symbol);
    CREATE TABLE IF NOT EXISTS watchlist (
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      symbol TEXT NOT NULL,
      PRIMARY KEY (user_id, symbol)
    );
  `);
  return db;
}

// Run fn inside an immediate transaction (takes the write lock up front, so balance checks cannot race).
function tx(db, fn) {
  db.exec('BEGIN IMMEDIATE');
  try { const r = fn(); db.exec('COMMIT'); return r; }
  catch (e) { db.exec('ROLLBACK'); throw e; }
}

module.exports = { openDb, tx };
