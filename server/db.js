'use strict';
/* SQLite store (node:sqlite, built into Node 22.13+). Seeds from seed.json on first run. */
const fs = require('fs');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');

const DATA_DIR = path.join(__dirname, '..', 'data');
fs.mkdirSync(DATA_DIR, { recursive: true });
fs.mkdirSync(path.join(DATA_DIR, 'voice'), { recursive: true });
fs.mkdirSync(path.join(DATA_DIR, 'stickers'), { recursive: true });
const DB_PATH = path.join(DATA_DIR, 'shrine.db');
const db = new DatabaseSync(DB_PATH);

db.exec(`
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT);
CREATE TABLE IF NOT EXISTS players (
  id INTEGER PRIMARY KEY, name TEXT NOT NULL, notionPageId TEXT, notionUrl TEXT,
  jerseyName TEXT, jerseyNumber INTEGER, positionLine TEXT, posCode TEXT, foot TEXT,
  energy INTEGER, goals INTEGER, assists INTEGER, played INTEGER, wins INTEGER, losses INTEGER,
  birthYear INTEGER, heightCm INTEGER, weightKg INTEGER, idol TEXT,
  awards TEXT NOT NULL DEFAULT '{}', skills TEXT NOT NULL DEFAULT '{}',
  codeHash TEXT, jerseyEdited INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS matches (
  id INTEGER PRIMARY KEY, seq INTEGER, title TEXT, competition TEXT, date TEXT, dateTime TEXT,
  scoreA INTEGER, scoreB INTEGER, teamAName TEXT, teamBName TEXT,
  teamA TEXT NOT NULL DEFAULT '[]', teamB TEXT NOT NULL DEFAULT '[]',
  puskas TEXT NOT NULL DEFAULT '[]', gold TEXT NOT NULL DEFAULT '[]',
  silver TEXT NOT NULL DEFAULT '[]', bronze TEXT NOT NULL DEFAULT '[]',
  notionPageId TEXT, tartanId INTEGER
);
CREATE TABLE IF NOT EXISTS performances (
  id INTEGER PRIMARY KEY, playerId INTEGER NOT NULL, matchId INTEGER NOT NULL,
  goals INTEGER NOT NULL DEFAULT 0, assists INTEGER NOT NULL DEFAULT 0,
  injuries INTEGER NOT NULL DEFAULT 0, star INTEGER NOT NULL DEFAULT 0,
  result TEXT, team TEXT, rating REAL, medal TEXT,
  UNIQUE(playerId, matchId)
);
CREATE TABLE IF NOT EXISTS tartans (
  id INTEGER PRIMARY KEY, name TEXT NOT NULL, lat REAL NOT NULL, lng REAL NOT NULL
);
CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY, playerId INTEGER, role TEXT NOT NULL DEFAULT 'player',
  createdAt INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS conversations (
  id INTEGER PRIMARY KEY, type TEXT NOT NULL, name TEXT, matchId INTEGER,
  createdBy INTEGER, createdAt INTEGER NOT NULL, closed INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS conversation_members (
  conversationId INTEGER NOT NULL, playerId INTEGER NOT NULL,
  PRIMARY KEY (conversationId, playerId)
);
CREATE TABLE IF NOT EXISTS messages (
  id INTEGER PRIMARY KEY, conversationId INTEGER NOT NULL, senderId INTEGER,
  kind TEXT NOT NULL DEFAULT 'text', body TEXT, meta TEXT,
  createdAt INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS sticker_packs (
  id INTEGER PRIMARY KEY, ownerId INTEGER NOT NULL, packName TEXT NOT NULL,
  title TEXT, stickers TEXT NOT NULL DEFAULT '[]', createdAt INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS gifs (
  id INTEGER PRIMARY KEY, ownerId INTEGER NOT NULL, url TEXT NOT NULL,
  label TEXT, createdAt INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS votes (
  matchId INTEGER NOT NULL, voterId INTEGER NOT NULL, playerId INTEGER NOT NULL,
  PRIMARY KEY (matchId, voterId)
);
CREATE TABLE IF NOT EXISTS attendance (
  matchId INTEGER NOT NULL, playerId INTEGER NOT NULL, status TEXT NOT NULL,
  PRIMARY KEY (matchId, playerId)
);
CREATE TABLE IF NOT EXISTS changes (
  id INTEGER PRIMARY KEY, adminId INTEGER NOT NULL, summary TEXT NOT NULL,
  createdAt INTEGER NOT NULL
);
`);

 // Migration: matches.status ('played' | 'upcoming') for scheduled future matches.
 // Existing rows (all played, all with scores) keep the default 'played'.
 try {
   const cols = db.prepare('PRAGMA table_info(matches)').all().map((c) => c.name);
   if (!cols.includes('status')) {
     db.exec(`ALTER TABLE matches ADD COLUMN status TEXT NOT NULL DEFAULT 'played'`);
   }
 } catch { /* column already exists or migration not applicable */ }

function getMeta(key) {
  const row = db.prepare('SELECT value FROM meta WHERE key = ?').get(key);
  return row ? row.value : null;
}function setMeta(key, value) {
  db.prepare('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, value);
}

function seedIfEmpty() {
  const count = db.prepare('SELECT COUNT(*) AS n FROM players').get().n;
  if (count > 0) return false;
  const seed = JSON.parse(fs.readFileSync(path.join(__dirname, 'seed.json'), 'utf-8'));
  setMeta('salt', seed.salt);
  setMeta('skillGroups', JSON.stringify(seed.skillGroups));
  const insP = db.prepare(`INSERT INTO players (id, name, notionPageId, notionUrl, jerseyName, jerseyNumber,
    positionLine, posCode, foot, energy, goals, assists, played, wins, losses,
    birthYear, heightCm, weightKg, idol, awards, skills, codeHash)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  for (const p of seed.players) {
    insP.run(p.id, p.name, p.notionPageId, p.notionUrl, p.jerseyName, p.jerseyNumber,
      p.positionLine, p.posCode, p.foot, p.energy, p.goals, p.assists, p.played, p.wins, p.losses,
      p.birthYear, p.heightCm, p.weightKg, p.idol,
      JSON.stringify(p.awards), JSON.stringify(p.skills), p.codeHash);
  }
  const insM = db.prepare(`INSERT INTO matches (id, seq, title, competition, date, dateTime, scoreA, scoreB,
    teamAName, teamBName, teamA, teamB, puskas, gold, silver, bronze, notionPageId, tartanId, status)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  for (const m of seed.matches) {
    insM.run(m.id, m.seq, m.title, m.competition, m.date, m.dateTime, m.scoreA, m.scoreB,
      m.teamAName, m.teamBName, JSON.stringify(m.teamA), JSON.stringify(m.teamB),
      JSON.stringify(m.puskas), JSON.stringify(m.gold), JSON.stringify(m.silver),
      JSON.stringify(m.bronze), m.notionPageId, m.tartanId, m.status || 'played');
  }
  const insPf = db.prepare(`INSERT INTO performances (id, playerId, matchId, goals, assists, injuries,
    star, result, team, rating, medal) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  for (const pf of seed.performances) {
    insPf.run(pf.id, pf.playerId, pf.matchId, pf.goals, pf.assists, pf.injuries,
      pf.star ? 1 : 0, pf.result, pf.team, pf.rating, pf.medal);
  }
  const insT = db.prepare('INSERT INTO tartans (id, name, lat, lng) VALUES (?, ?, ?, ?)');
  for (const t of seed.tartans) insT.run(t.id, t.name, t.lat, t.lng);
  if (seed.attendance) {
    const insA = db.prepare('INSERT OR IGNORE INTO attendance (matchId, playerId, status) VALUES (?, ?, ?)');
    for (const a of seed.attendance) insA.run(a.matchId, a.playerId, a.status);
  }
  // Default conversations: public group for everyone + (DMs/groups are created on demand)
  const now = Date.now();
  db.prepare(`INSERT INTO conversations (id, type, name, createdAt) VALUES (1, 'public', 'كروب جماعتنا', ?)`)
    .run(now);
  for (const p of seed.players) {
    db.prepare('INSERT INTO conversation_members (conversationId, playerId) VALUES (1, ?)').run(p.id);
  }
  return true;
}

seedIfEmpty();

module.exports = { db, getMeta, setMeta };
