'use strict';
/* Login codes: only salted SHA-256 hashes are stored (see seed.json).
   A code is accepted with or without dashes, any case. */
const crypto = require('crypto');
const { db, getMeta } = require('./db');

const AMMAR_ID = 21; // عمار صلال — the admin (id from the seed)

function normalizeCode(code) {
  return String(code || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
}

function hashCode(code) {
  const salt = getMeta('salt') || '';
  return crypto.createHash('sha256').update(salt + normalizeCode(code)).digest('hex');
}

function verifyCode(playerId, code) {
  const row = db.prepare('SELECT codeHash FROM players WHERE id = ?').get(playerId);
  if (!row || !row.codeHash) return false;
  const want = row.codeHash;
  const got = hashCode(code);
  if (want.length !== got.length) return false;
  return crypto.timingSafeEqual(Buffer.from(want), Buffer.from(got));
}

function createSession(playerId) {
  const token = crypto.randomBytes(32).toString('hex');
  const role = playerId === AMMAR_ID ? 'admin' : 'player';
  db.prepare('INSERT INTO sessions (token, playerId, role, createdAt) VALUES (?, ?, ?, ?)')
    .run(token, playerId, role, Date.now());
  return { token, role };
}

function getSession(req) {
  const h = req.headers.authorization || '';
  const token = h.startsWith('Bearer ') ? h.slice(7) : (req.query.token || null);
  if (!token) return null;
  const row = db.prepare('SELECT * FROM sessions WHERE token = ?').get(token);
  if (!row) return null;
  return { token, playerId: row.playerId, role: row.role };
}

function requireAuth(req, res, next) {
  const s = getSession(req);
  if (!s) return res.status(401).json({ error: 'not_logged_in' });
  req.session = s;
  next();
}

function requireAdmin(req, res, next) {
  const s = getSession(req);
  if (!s) return res.status(401).json({ error: 'not_logged_in' });
  if (s.role !== 'admin') return res.status(403).json({ error: 'admin_only' });
  req.session = s;
  next();
}

module.exports = { normalizeCode, hashCode, verifyCode, createSession, getSession, requireAuth, requireAdmin, AMMAR_ID };
