'use strict';
const crypto = require('crypto');
const { tx } = require('./db');

const SESSION_MS = 30 * 24 * 3600 * 1000;
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
const hashPw = (pw, salt) => crypto.scryptSync(pw, salt, 64).toString('hex');

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

function validCreds(username, password) {
  if (typeof username !== 'string' || !/^[A-Za-z0-9_.-]{3,30}$/.test(username))
    throw new HttpError(400, 'Username must be 3-30 characters: letters, digits, _ . -');
  if (typeof password !== 'string' || password.length < 8 || password.length > 200)
    throw new HttpError(400, 'Password must be 8-200 characters');
}

function createSession(db, userId, now) {
  const token = crypto.randomBytes(32).toString('hex');
  db.prepare('INSERT INTO sessions(token_hash,user_id,expires_at) VALUES (?,?,?)').run(sha(token), userId, now + SESSION_MS);
  return token;
}

function register(db, cfg, username, password, now = Date.now()) {
  validCreds(username, password);
  const salt = crypto.randomBytes(16).toString('hex');
  return tx(db, () => {
    if (db.prepare('SELECT 1 FROM users WHERE username = ?').get(username)) throw new HttpError(409, 'Username already taken');
    const r = db.prepare('INSERT INTO users(username,salt,pass_hash,cash_paise,created_at) VALUES (?,?,?,?,?)')
      .run(username, salt, hashPw(password, salt), cfg.startingCashPaise, now);
    const id = Number(r.lastInsertRowid);
    return { token: createSession(db, id, now), user: { id, username } };
  });
}

function login(db, username, password, now = Date.now()) {
  const u = typeof username === 'string' ? db.prepare('SELECT * FROM users WHERE username = ?').get(username) : null;
  const given = Buffer.from(hashPw(String(password || ''), u ? u.salt : '0'.repeat(32)), 'hex');
  const ok = u && crypto.timingSafeEqual(given, Buffer.from(u.pass_hash, 'hex'));
  if (!ok) throw new HttpError(401, 'Wrong username or password');
  return { token: createSession(db, u.id, now), user: { id: u.id, username: u.username } };
}

function userFromToken(db, token, now = Date.now()) {
  if (!token) return null;
  const row = db.prepare(`SELECT u.id, u.username FROM sessions s JOIN users u ON u.id = s.user_id
                          WHERE s.token_hash = ? AND s.expires_at > ?`).get(sha(token), now);
  return row || null;
}

function logout(db, token) { db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(sha(token)); }

module.exports = { register, login, userFromToken, logout, HttpError };
