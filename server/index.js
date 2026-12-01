'use strict';
/* Shrine of Ball — standalone server. npm install && npm start -> http://localhost:3000 */
// tiny .env loader (no dependency)
try {
  const dotenv = fs.readFileSync(path.join(__dirname, '..', '.env'), 'utf-8');
  for (const line of dotenv.split('\n')) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^['"]|['"]$/g, '');
  }
} catch { /* no .env file — defaults apply */ }
const path = require('path');
const fs = require('fs');
const http = require('http');
const crypto = require('crypto');
const express = require('express');
const { WebSocketServer } = require('ws');
const { db, getMeta, setMeta } = require('./db');
const auth = require('./auth');
const notion = require('./notion');
const telegram = require('./telegram');

const app = express();
const PORT = Number(process.env.PORT || 3000);
app.use(express.json({ limit: '15mb' }));
app.use(express.urlencoded({ extended: false }));

/* ---------- helpers ---------- */
function rowPlayer(r) {
  if (!r) return null;
  return {
    id: r.id, name: r.name, notionPageId: r.notionPageId, jerseyName: r.jerseyName,
    jerseyNumber: r.jerseyNumber, positionLine: r.positionLine, posCode: r.posCode,
    foot: r.foot, energy: r.energy, goals: r.goals, assists: r.assists,
    played: r.played, wins: r.wins, losses: r.losses, birthYear: r.birthYear,
    heightCm: r.heightCm, weightKg: r.weightKg, idol: r.idol,
    awards: JSON.parse(r.awards || '{}'), skills: JSON.parse(r.skills || '{}'),
  };
}
function rowMatch(r) {
  if (!r) return null;
  return {
    id: r.id, seq: r.seq, title: r.title, competition: r.competition, date: r.date,
    dateTime: r.dateTime, status: r.status || 'played', scoreA: r.scoreA, scoreB: r.scoreB,
    teamAName: r.teamAName, teamBName: r.teamBName,
    teamA: JSON.parse(r.teamA || '[]'), teamB: JSON.parse(r.teamB || '[]'),
    puskas: JSON.parse(r.puskas || '[]'), gold: JSON.parse(r.gold || '[]'),
    silver: JSON.parse(r.silver || '[]'), bronze: JSON.parse(r.bronze || '[]'),
    notionPageId: r.notionPageId, tartanId: r.tartanId,
  };
}
function visiblePlayer(r, viewer) {
  const p = rowPlayer(r);
  if (!p) return null;
  // Skills privacy (server-side): only the admin and the player themself receive
  // skill details. Everyone else gets no skill data at all + a flag to render blurred.
  const canSee = !!viewer && (viewer.role === 'admin' || viewer.playerId === p.id);
  if (!canSee) { p.skills = {}; p.skillsHidden = true; }
  return p;
}
function publicState(viewer) {
  const players = db.prepare('SELECT * FROM players ORDER BY name').all().map((r) => visiblePlayer(r, viewer));
  const matches = db.prepare('SELECT * FROM matches ORDER BY date DESC, seq DESC').all().map(rowMatch);
  const performances = db.prepare('SELECT * FROM performances ORDER BY matchId, playerId').all();
  const tartans = db.prepare('SELECT * FROM tartans ORDER BY id').all();
  const skillGroups = JSON.parse(getMeta('skillGroups') || '{}');
  return { players, matches, performances, tartans, skillGroups, lastSyncAt: getMeta('lastSyncAt') };
}
function logChange(adminId, summary) {
  db.prepare('INSERT INTO changes (adminId, summary, createdAt) VALUES (?, ?, ?)')
    .run(adminId, summary, Date.now());
}
function playerName(id) {
  const r = db.prepare('SELECT name FROM players WHERE id = ?').get(id);
  return r ? r.name : null;
}

/* ---------- public API ---------- */
app.get('/api/state', (req, res) => res.json(publicState(auth.getSession(req))));
app.get('/api/players/:id', (req, res) => {
  const p = visiblePlayer(db.prepare('SELECT * FROM players WHERE id = ?').get(req.params.id), auth.getSession(req));
  if (!p) return res.status(404).json({ error: 'not_found' });
  const perfs = db.prepare('SELECT * FROM performances WHERE playerId = ? ORDER BY matchId').all(p.id);
  const matches = db.prepare('SELECT * FROM matches').all().map(rowMatch);
  res.json({ player: p, performances: perfs, matches });
});
app.get('/api/matches/:id', (req, res) => {
  const m = rowMatch(db.prepare('SELECT * FROM matches WHERE id = ?').get(req.params.id));
  if (!m) return res.status(404).json({ error: 'not_found' });
  const perfs = db.prepare('SELECT * FROM performances WHERE matchId = ? ORDER BY playerId').all(m.id);
  const players = db.prepare('SELECT * FROM players').all().map((r) => visiblePlayer(r, auth.getSession(req)));
  const votes = db.prepare('SELECT voterId, playerId FROM votes WHERE matchId = ?').all(m.id);
  const attendance = db.prepare('SELECT playerId, status FROM attendance WHERE matchId = ?').all(m.id);
  res.json({ match: m, performances: perfs, players, votes, attendance });
});
app.get('/api/config', (req, res) => res.json({
  telegramConfigured: !!telegram.botToken(),
  notionConfigured: !!(process.env.NOTION_API_KEY || '').trim(),
}));

/* ---------- auth ---------- */
app.post('/api/auth/login', (req, res) => {
  const { playerId, code } = req.body || {};
  const pid = Number(playerId);
  if (!pid || !code) return res.status(400).json({ error: 'missing_fields' });
  if (!auth.verifyCode(pid, String(code))) return res.status(401).json({ error: 'wrong_code' });
  const { token, role } = auth.createSession(pid);
  const player = visiblePlayer(db.prepare('SELECT * FROM players WHERE id = ?').get(pid), { playerId: pid, role });
  res.json({ token, role, player });
});
app.post('/api/auth/logout', auth.requireAuth, (req, res) => {
  db.prepare('DELETE FROM sessions WHERE token = ?').run(req.session.token);
  res.json({ ok: true });
});
app.get('/api/auth/me', (req, res) => {
  const s = auth.getSession(req);
  if (!s) return res.json({ loggedIn: false });
  const player = visiblePlayer(db.prepare('SELECT * FROM players WHERE id = ?').get(s.playerId), s);
  res.json({ loggedIn: true, role: s.role, player });
});

/* ---------- admin ---------- */
app.put('/api/admin/players/:id', auth.requireAdmin, (req, res) => {
  const id = Number(req.params.id);
  const b = req.body || {};
  const allowed = ['jerseyName', 'jerseyNumber', 'goals', 'assists', 'played', 'wins', 'losses',
    'energy', 'posCode', 'foot', 'positionLine', 'birthYear', 'heightCm', 'weightKg', 'idol', 'name'];
  const sets = [];
  const vals = [];
  for (const k of allowed) {
    if (b[k] !== undefined) { sets.push(`${k} = ?`); vals.push(b[k] === '' ? null : b[k]); }
  }
  if (b.jerseyName !== undefined || b.jerseyNumber !== undefined) sets.push('jerseyEdited = 1');
  if (!sets.length) return res.status(400).json({ error: 'nothing_to_update' });
  const before = db.prepare('SELECT name, jerseyName, jerseyNumber, goals, assists FROM players WHERE id = ?').get(id);
  if (!before) return res.status(404).json({ error: 'not_found' });
  db.prepare(`UPDATE players SET ${sets.join(', ')} WHERE id = ?`).run(...vals, id);
  logChange(req.session.playerId, `عدّل ${before.name}: ${Object.keys(b).join('، ')}`);
  res.json({ player: visiblePlayer(db.prepare('SELECT * FROM players WHERE id = ?').get(id), req.session) });
});
app.post('/api/admin/players', auth.requireAdmin, (req, res) => {
  const b = req.body || {};
  if (!b.name) return res.status(400).json({ error: 'name_required' });
  const info = db.prepare(`INSERT INTO players (name, jerseyName, jerseyNumber, positionLine, posCode, foot,
    energy, goals, assists, played, wins, losses, birthYear, heightCm, weightKg, idol, awards, skills)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '{}', '{}')`).run(
    b.name, b.jerseyName || null, b.jerseyNumber ?? null, b.positionLine || null, b.posCode || null,
    b.foot || null, b.energy ?? null, b.goals ?? 0, b.assists ?? 0, b.played ?? 0, b.wins ?? 0,
    b.losses ?? 0, b.birthYear ?? null, b.heightCm ?? null, b.weightKg ?? null, b.idol || null);
  const id = Number(info.lastInsertRowid);
  db.prepare('INSERT INTO conversation_members (conversationId, playerId) VALUES (1, ?)').run(id);
  logChange(req.session.playerId, `أضاف لاعباً جديداً: ${b.name}`);
  res.json({ player: visiblePlayer(db.prepare('SELECT * FROM players WHERE id = ?').get(id), req.session) });
});
app.post('/api/admin/players/:id/code', auth.requireAdmin, (req, res) => {
  // (Re)assign a login code to a player — stores only its salted hash.
  const id = Number(req.params.id);
  const code = String((req.body || {}).code || '');
  if (!/^[A-Za-z0-9-]{16,19}$/.test(code)) return res.status(400).json({ error: 'bad_code' });
  db.prepare('UPDATE players SET codeHash = ? WHERE id = ?').run(auth.hashCode(code), id);
  logChange(req.session.playerId, `غيّر كود الدخول للاعب ${playerName(id)}`);
  res.json({ ok: true });
});
app.put('/api/admin/matches/:id', auth.requireAdmin, (req, res) => {
  const id = Number(req.params.id);
  const b = req.body || {};
  const allowed = ['title', 'competition', 'date', 'dateTime', 'scoreA', 'scoreB', 'teamAName', 'teamBName', 'tartanId'];
  const sets = [];
  const vals = [];
  for (const k of allowed) if (b[k] !== undefined) { sets.push(`${k} = ?`); vals.push(b[k]); }
  if (b.teamA) { sets.push('teamA = ?'); vals.push(JSON.stringify(b.teamA)); }
  if (b.teamB) { sets.push('teamB = ?'); vals.push(JSON.stringify(b.teamB)); }
  for (const k of ['puskas', 'gold', 'silver', 'bronze']) {
    if (b[k]) { sets.push(`${k} = ?`); vals.push(JSON.stringify(b[k])); }
  }
  // A match with a final score is played, whatever its previous status was.
  if (b.scoreA != null && b.scoreB != null) {
    sets.push('status = ?'); vals.push('played');
  } else if (b.status !== undefined) {
    if (!['upcoming', 'played'].includes(b.status)) return res.status(400).json({ error: 'bad_status' });
    sets.push('status = ?'); vals.push(b.status);
  }
  if (!sets.length) return res.status(400).json({ error: 'nothing_to_update' });
  const before = db.prepare('SELECT title FROM matches WHERE id = ?').get(id);
  db.prepare(`UPDATE matches SET ${sets.join(', ')} WHERE id = ?`).run(...vals, id);
  logChange(req.session.playerId, `عدّل مباراة ${before ? before.title : '#' + id}`);
  res.json({ match: rowMatch(db.prepare('SELECT * FROM matches WHERE id = ?').get(id)) });
});
app.delete('/api/admin/matches/:id', auth.requireAdmin, (req, res) => {
  const id = Number(req.params.id);
  const m = db.prepare('SELECT title FROM matches WHERE id = ?').get(id);
  if (!m) return res.status(404).json({ error: 'not_found' });
  db.prepare('DELETE FROM performances WHERE matchId = ?').run(id);
  db.prepare('DELETE FROM votes WHERE matchId = ?').run(id);
  db.prepare('DELETE FROM attendance WHERE matchId = ?').run(id);
  const convs = db.prepare('SELECT id FROM conversations WHERE matchId = ?').all(id);
  for (const c of convs) {
    db.prepare('DELETE FROM messages WHERE conversationId = ?').run(c.id);
    db.prepare('DELETE FROM conversation_members WHERE conversationId = ?').run(c.id);
    db.prepare('DELETE FROM conversations WHERE id = ?').run(c.id);
  }
  db.prepare('DELETE FROM matches WHERE id = ?').run(id);
  logChange(req.session.playerId, `حذف مباراة: ${m.title}`);
  res.json({ ok: true });
});
app.post('/api/admin/matches', auth.requireAdmin, (req, res) => {
  const b = req.body || {};
  if (!b.title || !b.date) return res.status(400).json({ error: 'title_date_required' });
  // Scheduling: an upcoming match has a future kickoff, a tartan, and no score yet.
  const wantUpcoming = b.status === 'upcoming';
  let dateTime = b.dateTime || null;
  if (b.time && b.date) dateTime = `${b.date}T${b.time}:00+03:00`; // kickoff entered in Baghdad time
  else if (b.date && !dateTime) dateTime = `${b.date}T18:00:00+03:00`;
  if (wantUpcoming) {
    const kickoff = dateTime ? new Date(dateTime) : new Date(b.date + 'T00:00:00');
    if (isNaN(kickoff) || kickoff.getTime() <= Date.now()) {
      return res.status(400).json({ error: 'date_must_be_future' });
    }
  }
  const status = wantUpcoming ? 'upcoming' : 'played';
  const seq = (db.prepare('SELECT MAX(seq) m FROM matches').get().m || 0) + 1;
  const info = db.prepare(`INSERT INTO matches (seq, title, competition, date, dateTime, status, scoreA, scoreB,
    teamAName, teamBName, teamA, teamB, puskas, gold, silver, bronze, tartanId)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '[]', '[]', '[]', '[]', ?)`)
    .run(seq, b.title, b.competition || 'Laliga', b.date, dateTime, status,
      wantUpcoming ? null : (b.scoreA ?? null), wantUpcoming ? null : (b.scoreB ?? null),
      b.teamAName || '🍓 الفراولة', b.teamBName || '🍌 الموز',
      JSON.stringify(b.teamA || []), JSON.stringify(b.teamB || []), b.tartanId ?? null);
  const id = Number(info.lastInsertRowid);
  logChange(req.session.playerId, `أضاف مباراة جديدة: ${b.title}`);
  // auto temporary group for the new match
  db.prepare(`INSERT INTO conversations (type, name, matchId, createdBy, createdAt) VALUES ('temp', ?, ?, ?, ?)`)
    .run(`كروب ${b.title}`, id, req.session.playerId, Date.now());
  const convId = Number(db.prepare('SELECT last_insert_rowid() r').get().r);
  for (const nm of [...(b.teamA || []), ...(b.teamB || [])]) {
    const p = db.prepare('SELECT id FROM players WHERE name = ?').get(nm);
    if (p) db.prepare('INSERT OR IGNORE INTO conversation_members (conversationId, playerId) VALUES (?, ?)').run(convId, p.id);
  }
  res.json({ match: rowMatch(db.prepare('SELECT * FROM matches WHERE id = ?').get(id)) });
});
app.put('/api/admin/performances/:id', auth.requireAdmin, (req, res) => {
  const id = Number(req.params.id);
  const b = req.body || {};
  const allowed = ['goals', 'assists', 'injuries', 'rating', 'medal', 'result', 'team', 'star'];
  const sets = [];
  const vals = [];
  for (const k of allowed) {
    if (b[k] !== undefined) {
      sets.push(`${k} = ?`);
      vals.push(k === 'star' ? (b[k] ? 1 : 0) : b[k]);
    }
  }
  if (!sets.length) return res.status(400).json({ error: 'nothing_to_update' });
  db.prepare(`UPDATE performances SET ${sets.join(', ')} WHERE id = ?`).run(...vals, id);
  res.json({ ok: true });
});
app.post('/api/admin/tartans', auth.requireAdmin, (req, res) => {
  const b = req.body || {};
  if (!b.name || b.lat == null || b.lng == null) return res.status(400).json({ error: 'missing_fields' });
  const info = db.prepare('INSERT INTO tartans (name, lat, lng) VALUES (?, ?, ?)').run(b.name, b.lat, b.lng);
  logChange(req.session.playerId, `أضاف تارتان جديد: ${b.name}`);
  res.json({ tartan: db.prepare('SELECT * FROM tartans WHERE id = ?').get(Number(info.lastInsertRowid)) });
});
app.put('/api/admin/tartans/:id', auth.requireAdmin, (req, res) => {
  const id = Number(req.params.id);
  const b = req.body || {};
  const sets = [];
  const vals = [];
  for (const k of ['name', 'lat', 'lng']) if (b[k] !== undefined) { sets.push(`${k} = ?`); vals.push(b[k]); }
  if (!sets.length) return res.status(400).json({ error: 'nothing_to_update' });
  db.prepare(`UPDATE tartans SET ${sets.join(', ')} WHERE id = ?`).run(...vals, id);
  res.json({ tartan: db.prepare('SELECT * FROM tartans WHERE id = ?').get(id) });
});
app.delete('/api/admin/tartans/:id', auth.requireAdmin, (req, res) => {
  const id = Number(req.params.id);
  db.prepare('UPDATE matches SET tartanId = NULL WHERE tartanId = ?').run(id);
  db.prepare('DELETE FROM tartans WHERE id = ?').run(id);
  logChange(req.session.playerId, `حذف تارتان #${id}`);
  res.json({ ok: true });
});
app.get('/api/admin/changes', auth.requireAdmin, (req, res) => {
  const rows = db.prepare('SELECT * FROM changes ORDER BY createdAt DESC LIMIT 200').all();
  res.json(rows.map((r) => ({ ...r, adminName: playerName(r.adminId) })));
});
app.post('/api/sync', auth.requireAdmin, async (req, res) => {
  try {
    const stats = await notion.syncFromNotion();
    broadcast({ type: 'state-changed' });
    res.json({ ok: true, ...stats });
  } catch (e) {
    res.status(400).json({ error: e.code || 'sync_failed', message: e.message });
  }
});
app.get('/api/sync/status', (req, res) => res.json({
  notionConfigured: !!(process.env.NOTION_API_KEY || '').trim(),
  lastSyncAt: getMeta('lastSyncAt'),
}));

/* ---------- chat ---------- */
function listConversations(playerId) {
  const rows = db.prepare(`SELECT c.* FROM conversations c
    JOIN conversation_members m ON m.conversationId = c.id
    WHERE m.playerId = ? ORDER BY c.id`).all(playerId);
  return rows.map((c) => {
    const last = db.prepare('SELECT * FROM messages WHERE conversationId = ? ORDER BY id DESC LIMIT 1').get(c.id);
    const members = db.prepare('SELECT playerId FROM conversation_members WHERE conversationId = ?').all(c.id).map((x) => x.playerId);
    return { ...c, members, lastMessage: last || null };
  });
}
function conversationName(c, viewerId) {
  if (c.type === 'public') return 'كروب جماعتنا';
  if (c.type === 'temp' || c.type === 'group') return c.name;
  if (c.type === 'dm') {
    const other = db.prepare('SELECT playerId FROM conversation_members WHERE conversationId = ? AND playerId != ? LIMIT 1')
      .get(c.id, viewerId);
    return other ? playerName(other.playerId) : 'محادثة خاصة';
  }
  return c.name || 'محادثة';
}
app.get('/api/chat/conversations', auth.requireAuth, (req, res) => {
  const list = listConversations(req.session.playerId);
  res.json(list.map((c) => ({ ...c, displayName: conversationName(c, req.session.playerId) })));
});
app.post('/api/chat/conversations', auth.requireAuth, (req, res) => {
  const b = req.body || {};
  const me = req.session.playerId;
  if (b.type === 'dm') {
    const other = Number(b.playerId);
    if (!other || other === me) return res.status(400).json({ error: 'bad_dm' });
    const existing = db.prepare(`SELECT c.id FROM conversations c
      WHERE c.type = 'dm' AND EXISTS (SELECT 1 FROM conversation_members m1 WHERE m1.conversationId = c.id AND m1.playerId = ?)
      AND EXISTS (SELECT 1 FROM conversation_members m2 WHERE m2.conversationId = c.id AND m2.playerId = ?)`)
      .get(me, other);
    if (existing) return res.json({ id: existing.id });
    const info = db.prepare(`INSERT INTO conversations (type, createdBy, createdAt) VALUES ('dm', ?, ?)`)
      .run(me, Date.now());
    const id = Number(info.lastInsertRowid);
    db.prepare('INSERT INTO conversation_members (conversationId, playerId) VALUES (?, ?), (?, ?)').run(id, me, id, other);
    return res.json({ id });
  }
  if (b.type === 'group') {
    if (!b.name) return res.status(400).json({ error: 'name_required' });
    const members = [...new Set([me, ...((b.memberIds || []).map(Number).filter(Boolean))])];
    const info = db.prepare(`INSERT INTO conversations (type, name, createdBy, createdAt) VALUES ('group', ?, ?, ?)`)
      .run(b.name, me, Date.now());
    const id = Number(info.lastInsertRowid);
    for (const pid of members) db.prepare('INSERT INTO conversation_members (conversationId, playerId) VALUES (?, ?)').run(id, pid);
    return res.json({ id });
  }
  return res.status(400).json({ error: 'bad_type' });
});
app.get('/api/chat/conversations/:id/messages', auth.requireAuth, (req, res) => {
  const cid = Number(req.params.id);
  const member = db.prepare('SELECT 1 FROM conversation_members WHERE conversationId = ? AND playerId = ?')
    .get(cid, req.session.playerId);
  if (!member) return res.status(403).json({ error: 'not_member' });
  const after = Number(req.query.after || 0);
  const msgs = db.prepare('SELECT * FROM messages WHERE conversationId = ? AND id > ? ORDER BY id ASC LIMIT 200')
    .all(cid, after);
  res.json(msgs.map((m) => ({ ...m, senderName: m.senderId ? playerName(m.senderId) : null, meta: m.meta ? JSON.parse(m.meta) : null })));
});
app.post('/api/chat/conversations/:id/messages', auth.requireAuth, (req, res) => {
  const cid = Number(req.params.id);
  const b = req.body || {};
  const member = db.prepare('SELECT 1 FROM conversation_members WHERE conversationId = ? AND playerId = ?')
    .get(cid, req.session.playerId);
  if (!member) return res.status(403).json({ error: 'not_member' });
  const kind = ['text', 'sticker', 'gif'].includes(b.kind) ? b.kind : 'text';
  if (kind === 'text' && !String(b.body || '').trim()) return res.status(400).json({ error: 'empty' });
  if ((kind === 'sticker' || kind === 'gif') && !b.meta) return res.status(400).json({ error: 'missing_meta' });
  const info = db.prepare('INSERT INTO messages (conversationId, senderId, kind, body, meta, createdAt) VALUES (?, ?, ?, ?, ?, ?)')
    .run(cid, req.session.playerId, kind, b.body || null, b.meta ? JSON.stringify(b.meta) : null, Date.now());
  const msg = db.prepare('SELECT * FROM messages WHERE id = ?').get(Number(info.lastInsertRowid));
  const out = { ...msg, senderName: playerName(msg.senderId), meta: msg.meta ? JSON.parse(msg.meta) : null };
  broadcastToConversation(cid, { type: 'message', conversationId: cid, message: out });
  res.json(out);
});
app.post('/api/chat/conversations/:id/voice', auth.requireAuth, (req, res) => {
  const cid = Number(req.params.id);
  const b = req.body || {};
  const member = db.prepare('SELECT 1 FROM conversation_members WHERE conversationId = ? AND playerId = ?')
    .get(cid, req.session.playerId);
  if (!member) return res.status(403).json({ error: 'not_member' });
  const b64 = String(b.audio || '');
  const seconds = Number(b.seconds || 0);
  if (!b64 || b64.length < 100) return res.status(400).json({ error: 'empty_audio' });
  const buf = Buffer.from(b64.replace(/^data:audio\/\w+;base64,/, ''), 'base64');
  if (buf.length > 5 * 1024 * 1024) return res.status(400).json({ error: 'too_big' });
  const fname = `v_${Date.now()}_${crypto.randomBytes(4).toString('hex')}.webm`;
  fs.writeFileSync(path.join(__dirname, '..', 'data', 'voice', fname), buf);
  const info = db.prepare('INSERT INTO messages (conversationId, senderId, kind, body, meta, createdAt) VALUES (?, ?, ?, ?, ?, ?)')
    .run(cid, req.session.playerId, 'voice', null, JSON.stringify({ url: `/voice/${fname}`, seconds }), Date.now());
  const msg = db.prepare('SELECT * FROM messages WHERE id = ?').get(Number(info.lastInsertRowid));
  const out = { ...msg, senderName: playerName(msg.senderId), meta: JSON.parse(msg.meta) };
  broadcastToConversation(cid, { type: 'message', conversationId: cid, message: out });
  res.json(out);
});
app.use('/voice', express.static(path.join(__dirname, '..', 'data', 'voice')));

/* ---------- stickers & GIFs ---------- */
app.get('/api/stickers/packs', auth.requireAuth, (req, res) => {
  res.json(telegram.listPacks(req.session.playerId).map((p) => ({
    ...p, stickers: p.stickers.map((s) => ({ ...s, url: s.file_path ? telegram.stickerFileUrl(s.file_path) : null })),
  })));
});
app.post('/api/stickers/packs', auth.requireAuth, async (req, res) => {
  try {
    const pack = await telegram.addPack(req.session.playerId, (req.body || {}).url);
    res.json({ ...pack, stickers: pack.stickers.map((s) => ({ ...s, url: s.file_path ? telegram.stickerFileUrl(s.file_path) : null })) });
  } catch (e) {
    res.status(400).json({ error: e.code || 'pack_failed', message: e.message });
  }
});
app.delete('/api/stickers/packs/:id', auth.requireAuth, (req, res) => {
  db.prepare('DELETE FROM sticker_packs WHERE id = ? AND ownerId = ?').run(req.params.id, req.session.playerId);
  res.json({ ok: true });
});
app.get('/api/gifs', auth.requireAuth, (req, res) => {
  res.json(db.prepare('SELECT * FROM gifs WHERE ownerId = ? ORDER BY createdAt DESC').all(req.session.playerId));
});
app.post('/api/gifs', auth.requireAuth, (req, res) => {
  const b = req.body || {};
  if (!b.url || !/^https?:\/\//.test(b.url)) return res.status(400).json({ error: 'bad_url' });
  const info = db.prepare('INSERT INTO gifs (ownerId, url, label, createdAt) VALUES (?, ?, ?, ?)')
    .run(req.session.playerId, b.url, b.label || '', Date.now());
  res.json(db.prepare('SELECT * FROM gifs WHERE id = ?').get(Number(info.lastInsertRowid)));
});
app.delete('/api/gifs/:id', auth.requireAuth, (req, res) => {
  db.prepare('DELETE FROM gifs WHERE id = ? AND ownerId = ?').run(req.params.id, req.session.playerId);
  res.json({ ok: true });
});

/* ---------- votes & attendance ---------- */
app.post('/api/matches/:id/vote', auth.requireAuth, (req, res) => {
  const mid = Number(req.params.id);
  const pid = Number((req.body || {}).playerId);
  if (!pid) return res.status(400).json({ error: 'missing_player' });
  db.prepare(`INSERT INTO votes (matchId, voterId, playerId) VALUES (?, ?, ?)
    ON CONFLICT(matchId, voterId) DO UPDATE SET playerId = excluded.playerId`)
    .run(mid, req.session.playerId, pid);
  res.json({ ok: true });
});
app.post('/api/matches/:id/attendance', auth.requireAuth, (req, res) => {
  const mid = Number(req.params.id);
  const status = String((req.body || {}).status || '');
  if (!['in', 'out', 'maybe'].includes(status)) return res.status(400).json({ error: 'bad_status' });
  db.prepare(`INSERT INTO attendance (matchId, playerId, status) VALUES (?, ?, ?)
    ON CONFLICT(matchId, playerId) DO UPDATE SET status = excluded.status`)
    .run(mid, req.session.playerId, status);
  res.json({ ok: true });
});

/* ---------- static client ---------- */
app.use(express.static(path.join(__dirname, '..', 'public')));
app.get('/assets/*', (req, res) => res.status(404).send('asset not found'));
app.get('*', (req, res) => {
  if (req.path.startsWith('/api/')) return res.status(404).json({ error: 'not_found' });
  res.sendFile(path.join(__dirname, '..', 'public', 'index.html'));
});

/* ---------- WebSocket: live chat + call signalling ---------- */
const server = http.createServer(app);
const wss = new WebSocketServer({ server });
const clients = new Map(); // token -> ws
const callRooms = new Map(); // roomKey -> Set<token>

function broadcast(msg) {
  const s = JSON.stringify(msg);
  for (const ws of clients.values()) if (ws.readyState === 1) ws.send(s);
}
function broadcastToConversation(cid, msg) {
  const members = db.prepare('SELECT playerId FROM conversation_members WHERE conversationId = ?').all(cid)
    .map((r) => r.playerId);
  const s = JSON.stringify(msg);
  for (const [token, ws] of clients) {
    const sess = db.prepare('SELECT playerId FROM sessions WHERE token = ?').get(token);
    if (sess && members.includes(sess.playerId) && ws.readyState === 1) ws.send(s);
  }
}
wss.on('connection', (ws, req) => {
  const url = new URL(req.url, 'http://localhost');
  const token = url.searchParams.get('token');
  const sess = token ? db.prepare('SELECT * FROM sessions WHERE token = ?').get(token) : null;
  if (!sess) { ws.close(4001, 'unauthorized'); return; }
  clients.set(token, ws);
  ws.playerId = sess.playerId;
  ws.on('message', (raw) => {
    let msg;
    try { msg = JSON.parse(raw); } catch { return; }
    if (msg.type === 'call-signal') {
      // relay signalling (offer/answer/ice/join/leave) to the other members of the call room
      const room = String(msg.room || '');
      if (!room) return;
      if (msg.action === 'join') {
        if (!callRooms.has(room)) callRooms.set(room, new Set());
        callRooms.get(room).add(token);
        const peers = [...callRooms.get(room)].filter((t) => t !== token).map((t) => {
          const s = db.prepare('SELECT playerId FROM sessions WHERE token = ?').get(t);
          return s ? s.playerId : null;
        }).filter(Boolean);
        ws.send(JSON.stringify({ type: 'call-peers', room, peers }));
        for (const t of callRooms.get(room)) {
          if (t !== token && clients.get(t)?.readyState === 1) {
            clients.get(t).send(JSON.stringify({ type: 'call-signal', room, action: 'peer-joined', from: sess.playerId }));
          }
        }
        return;
      }
      if (msg.action === 'leave') {
        if (callRooms.has(room)) {
          callRooms.get(room).delete(token);
          for (const t of callRooms.get(room)) {
            if (clients.get(t)?.readyState === 1) {
              clients.get(t).send(JSON.stringify({ type: 'call-signal', room, action: 'peer-left', from: sess.playerId }));
            }
          }
        }
        return;
      }
      // offer/answer/ice: relay to target peer (msg.to = playerId) or whole room
      const targets = msg.to
        ? [...clients.entries()].filter(([, w]) => w.playerId === msg.to).map(([t]) => t)
        : [...(callRooms.get(room) || [])].filter((t) => t !== token);
      for (const t of targets) {
        const target = clients.get(t);
        if (target?.readyState === 1) {
          target.send(JSON.stringify({ type: 'call-signal', room, action: msg.action, from: sess.playerId, payload: msg.payload || null }));
        }
      }
    }
  });
  ws.on('close', () => {
    clients.delete(token);
    for (const [room, set] of callRooms) {
      if (set.delete(token)) {
        for (const t of set) {
          if (clients.get(t)?.readyState === 1) {
            clients.get(t).send(JSON.stringify({ type: 'call-signal', room, action: 'peer-left', from: sess.playerId }));
          }
        }
      }
    }
  });
});

server.listen(PORT, () => {
  console.log(`Shrine of Ball running at http://localhost:${PORT}`);
  if (!process.env.NOTION_API_KEY) console.log('NOTION_API_KEY not set — running on seeded data (sync disabled).');
  if (!process.env.TELEGRAM_BOT_TOKEN) console.log('TELEGRAM_BOT_TOKEN not set — sticker packs report not_configured.');
  // daily auto-sync when a key is configured
  if ((process.env.NOTION_API_KEY || '').trim()) {
    setInterval(() => {
      notion.syncFromNotion().then((s) => console.log('daily sync:', s)).catch((e) => console.log('daily sync failed:', e.message));
    }, 24 * 60 * 60 * 1000);
  }
});

module.exports = { app, server };
