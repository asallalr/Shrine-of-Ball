'use strict';
/* Live sync from the two Notion databases (spec §6.4 rules).
   Uses the Notion REST API with NOTION_API_KEY. No key => sync reports not_configured. */
const https = require('https');
const { db, getMeta, setMeta } = require('./db');

const PLAYERS_DB = '03035605-8e1f-82ba-b2f5-01dabb73b3a9';
const MATCHES_DB = '40935605-8e1f-8091-a952-dbc8a9ac1872';
const MATCHCOLS = ['15 Oct 2026 بالعزة', '23 Oct 2026 (1) بالعزة', '23 Oct 2026 (2) بالعزة',
  '5 Nov 2026 بالعزة', '6 Nov 2026 بليفربول', '19 Nov 2026 بالعزة'];
const MATCH_DATES = ['2026-10-15', '2026-10-23', '2026-10-23', '2026-11-05', '2026-11-06', '2026-11-19'];
const ALIASES = { 'بهاء الدين': 'بهاء (طبواسط)', 'اسكندر زبيدية': 'إسكندر زبيدية', 'حيدر عبدالمطلب': 'حيد عبدالمطلب' };

function normName(n) {
  return String(n || '').trim().replace(/[أإآ]/g, 'ا').replace(/\s+/g, ' ');
}
function canon(n) { return normName(ALIASES[n] || n); }

function notionPost(path, body) {
  const key = (process.env.NOTION_API_KEY || '').trim();
  return new Promise((resolve, reject) => {
    const data = JSON.stringify(body || {});
    const req = https.request({
      hostname: 'api.notion.com', path, method: 'POST',
      headers: {
        Authorization: `Bearer ${key}`, 'Notion-Version': '2022-06-28',
        'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data),
      },
    }, (res) => {
      let b = '';
      res.on('data', (c) => { b += c; });
      res.on('end', () => {
        try {
          const j = JSON.parse(b);
          if (res.statusCode >= 400) reject(new Error(j.message || `Notion ${res.statusCode}`));
          else resolve(j);
        } catch (e) { reject(new Error('bad notion response')); }
      });
    });
    req.on('error', reject);
    req.setTimeout(30000, () => req.destroy(new Error('notion timeout')));
    req.write(data);
    req.end();
  });
}

async function queryDatabase(dbId) {
  let out = [];
  let cursor;
  do {
    const body = { page_size: 100 };
    if (cursor) body.start_cursor = cursor;
    const res = await notionPost(`/v1/databases/${dbId}/query`, body);
    out = out.concat(res.results || []);
    cursor = res.has_more ? res.next_cursor : null;
  } while (cursor);
  return out;
}

function prop(page, name) {
  const p = (page.properties || {})[name];
  if (!p) return null;
  switch (p.type) {
    case 'title': return (p.title || []).map((t) => t.plain_text).join('');
    case 'rich_text': return (p.rich_text || []).map((t) => t.plain_text).join('');
    case 'number': return p.number;
    case 'select': return p.select ? p.select.name : null;
    case 'multi_select': return (p.multi_select || []).map((o) => o.name);
    case 'date': return p.date ? p.date.start : null;
    case 'formula': {
      const f = p.formula;
      if (!f) return null;
      return f.type === 'number' ? f.number : (f.type === 'string' ? f.string : (f.type === 'boolean' ? f.boolean : null));
    }
    case 'rollup': {
      const r = p.rollup;
      if (!r) return null;
      if (r.type === 'number') return r.number;
      if (r.type === 'array') return r.array;
      return null;
    }
    default: return null;
  }
}

function parseTokens(toks) {
  const d = { result: null, goals: 0, assists: 0, injuries: 0, star: false, played: false };
  if (!toks || !toks.length || (toks.length === 1 && toks[0] === 'X')) return d;
  d.played = true;
  for (const t of toks) {
    if (t === 'W' || t === 'L' || t === 'D') d.result = t;
    else if (t === '⭐️') d.star = true;
    else {
      let m = t.match(/(\d+)⚽️/); if (m) { d.goals = +m[1]; continue; }
      m = t.match(/(\d+)👟/); if (m) { d.assists = +m[1]; continue; }
      m = t.match(/(\d+)🩼/); if (m) { d.injuries = +m[1]; continue; }
    }
  }
  return d;
}

function medalFor(match, name) {
  const nn = canon(name);
  const has = (arr) => (arr || []).some((x) => canon(x) === nn);
  if (has(match.puskas)) return 'puskas';
  if (has(match.gold)) return 'gold';
  if (has(match.silver)) return 'silver';
  if (has(match.bronze)) return 'bronze';
  return null;
}

async function syncFromNotion() {
  if (!(process.env.NOTION_API_KEY || '').trim()) {
    const e = new Error('notion_not_configured');
    e.code = 'notion_not_configured';
    throw e;
  }
  const [playerPages, matchPages] = await Promise.all([
    queryDatabase(PLAYERS_DB), queryDatabase(MATCHES_DB),
  ]);
  const stats = { playersUpserted: 0, matchesUpserted: 0, performancesUpserted: 0, pruned: 0, players: 0, matches: 0 };

  // ---- matches first ----
  const matches = [];
  for (const pg of matchPages) {
    const seq = prop(pg, 'تسلسل');
    const title = prop(pg, 'اللعبة');
    const dateRaw = prop(pg, 'التاريخ');
    const date = dateRaw ? String(dateRaw).slice(0, 10) : null;
    const score = prop(pg, 'النتيجة') || '';
    const nums = score.match(/(\d+)\s*-\s*(\d+)/);
    let sa = nums ? +nums[1] : null;
    let sb = nums ? +nums[2] : null;
    const idx = MATCH_DATES.indexOf(date);
    if (title && title.includes('ليفربول')) { const t = sa; sa = sb; sb = t; }
    const m = {
      notionPageId: pg.id, seq, title,
      competition: title && title.includes('ليفربول') ? 'UEFA' : 'Laliga',
      date: idx >= 0 ? MATCH_DATES[idx] : date, dateTime: dateRaw,
      scoreA: sa, scoreB: sb,
      teamAName: title && title.includes('ليفربول') ? 'احنا' : '🍓 الفراولة',
      teamBName: title && title.includes('ليفربول') ? 'همه' : '🍌 الموز',
      teamA: prop(pg, 'Team 🍓') || [], teamB: prop(pg, 'Team 🍌') || [],
      puskas: prop(pg, '🏆 Puskás') || [], gold: prop(pg, '🥇 Gold Medal') || [],
      silver: prop(pg, '🥈 Silver Medal') || [], bronze: prop(pg, '🥉 Bronze Medal') || [],
      ratings: {},
    };
    // per-player rating columns: any other numeric property
    for (const [k, v] of Object.entries(pg.properties || {})) {
      if (v.type === 'number' && typeof v.number === 'number') m.ratings[canon(k)] = v.number;
    }
    matches.push(m);
  }
  const matchIdByKey = new Map();
  const upsertMatch = db.prepare(`INSERT INTO matches (seq, title, competition, date, dateTime, scoreA, scoreB,
    teamAName, teamBName, teamA, teamB, puskas, gold, silver, bronze, notionPageId, tartanId)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  // note: notionPageId has no UNIQUE constraint; match by id first, else title+date
  const findMatch = db.prepare('SELECT id FROM matches WHERE notionPageId = ?');
  const findMatchTD = db.prepare('SELECT id FROM matches WHERE title = ? AND date = ?');
  const tartanFor = (mid) => {
    const row = db.prepare('SELECT tartanId FROM matches WHERE id = ?').get(mid);
    return row ? row.tartanId : null;
  };
  for (const m of matches) {
    let row = findMatch.get(m.notionPageId);
    if (!row) row = findMatchTD.get(m.title, m.date);
    if (row) {
      const keepTartan = tartanFor(row.id);
      db.prepare(`UPDATE matches SET seq=?, title=?, competition=?, date=?, dateTime=?, scoreA=?, scoreB=?,
        teamAName=?, teamBName=?, teamA=?, teamB=?, puskas=?, gold=?, silver=?, bronze=?, notionPageId=?
        WHERE id=?`).run(m.seq, m.title, m.competition, m.date, m.dateTime, m.scoreA, m.scoreB,
        m.teamAName, m.teamBName, JSON.stringify(m.teamA), JSON.stringify(m.teamB),
        JSON.stringify(m.puskas), JSON.stringify(m.gold), JSON.stringify(m.silver),
        JSON.stringify(m.bronze), m.notionPageId, row.id);
      m.id = row.id;
      if (keepTartan) db.prepare('UPDATE matches SET tartanId = ? WHERE id = ?').run(keepTartan, row.id);
    } else {
      const info = upsertMatch.run(m.seq, m.title, m.competition, m.date, m.dateTime, m.scoreA, m.scoreB,
        m.teamAName, m.teamBName, JSON.stringify(m.teamA), JSON.stringify(m.teamB),
        JSON.stringify(m.puskas), JSON.stringify(m.gold), JSON.stringify(m.silver),
        JSON.stringify(m.bronze), m.notionPageId, null);
      m.id = Number(info.lastInsertRowid);
      // default tartan by title
      const tid = m.title && m.title.includes('ليفربول') ? 5 : 3;
      db.prepare('UPDATE matches SET tartanId = ? WHERE id = ?').run(tid, m.id);
    }
    matchIdByKey.set(`${m.title}|${m.date}`, m.id);
    stats.matchesUpserted++;
  }
  // dedupe sweep: same title+date keeps the lowest id
  const dupes = db.prepare(`SELECT title, date, COUNT(*) c FROM matches GROUP BY title, date HAVING c > 1`).all();
  for (const d of dupes) {
    const rows = db.prepare('SELECT id FROM matches WHERE title = ? AND date = ? ORDER BY id').all(d.title, d.date);
    for (const extra of rows.slice(1)) {
      db.prepare('UPDATE performances SET matchId = ? WHERE matchId = ?').run(rows[0].id, extra.id);
      db.prepare('DELETE FROM matches WHERE id = ?').run(extra.id);
    }
  }
  stats.matches = db.prepare('SELECT COUNT(*) n FROM matches').get().n;

  // ---- players ----
  const skillGroups = JSON.parse(getMeta('skillGroups') || '{}');
  const skillKeys = [...new Set(Object.values(skillGroups).flat())];
  const playerIdByCanon = new Map();
  for (const r of db.prepare('SELECT id, name FROM players').all()) playerIdByCanon.set(canon(r.name), r.id);
  const upsertPerf = db.prepare(`INSERT INTO performances (playerId, matchId, goals, assists, injuries, star, result, team, rating, medal)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(playerId, matchId) DO UPDATE SET goals=excluded.goals, assists=excluded.assists,
    injuries=excluded.injuries, star=excluded.star, result=excluded.result, team=excluded.team,
    rating=excluded.rating, medal=excluded.medal`);
  const ensurePlayer = (name) => {
    const key = canon(name);
    if (playerIdByCanon.has(key)) return playerIdByCanon.get(key);
    const info = db.prepare(`INSERT INTO players (name, awards, skills) VALUES (?, '{}', '{}')`).run(name);
    const id = Number(info.lastInsertRowid);
    playerIdByCanon.set(key, id);
    return id;
  };
  for (const pg of playerPages) {
    const name = prop(pg, 'اللاعب');
    if (!name) continue;
    const pid = ensurePlayer(name);
    const toks = MATCHCOLS.map((c) => parseTokens(prop(pg, c)));
    const playedAny = toks.some((t) => t.played);
    const goals = prop(pg, 'الأهداف ⚽️');
    const assists = prop(pg, 'الصناعات 👟');
    const played = prop(pg, 'لعب 🏟');
    const footArr = prop(pg, '👣') || [];
    let foot = null, posCode = null;
    for (const f of footArr) {
      if (String(f).startsWith('👣')) foot = String(f).replace('👣', '');
      else if (f) posCode = f;
    }
    const lineArr = prop(pg, 'المركز') || [];
    const skills = {};
    for (const k of skillKeys) {
      const v = prop(pg, k);
      skills[k] = typeof v === 'number' ? v : null;
    }
    const awardsRaw = prop(pg, 'الجوائز الفردية') || [];
    const awards = { puskas: 0, gold: 0, silver: 0, bronze: 0 };
    for (const item of awardsRaw) {
      let m = String(item).match(/(\d+)🏆/); if (m) { awards.puskas = +m[1]; continue; }
      m = String(item).match(/(\d+)🥇/); if (m) { awards.gold = +m[1]; continue; }
      m = String(item).match(/(\d+)🥈/); if (m) { awards.silver = +m[1]; continue; }
      m = String(item).match(/(\d+)🥉/); if (m) { awards.bronze = +m[1]; continue; }
    }
    const existing = db.prepare('SELECT jerseyEdited FROM players WHERE id = ?').get(pid);
    db.prepare(`UPDATE players SET notionPageId=?, notionUrl=?, positionLine=?, posCode=?, foot=?,
      goals=?, assists=?, played=?, wins=?, losses=?, birthYear=?, heightCm=?, weightKg=?, idol=?,
      awards=?, skills=? WHERE id=?`).run(
      pg.id, pg.url, lineArr[0] || null, posCode, foot, goals, assists, played,
      prop(pg, 'فاز ✅️'), prop(pg, 'خسر ❌️'), prop(pg, 'BD 🗓'), prop(pg, 'الطول cm 📏'),
      prop(pg, 'الوزن kg ⚖️'), prop(pg, 'القدوة 🐐'),
      JSON.stringify(awards), JSON.stringify(skills), pid);
    if (!existing.jerseyEdited) {
      // jersey stays as-is (never overwritten by sync unless never set)
    }
    stats.playersUpserted++;
    // performances from tokens
    toks.forEach((t, i) => {
      const m = matches[i];
      if (!m) return;
      const team = (m.teamA || []).some((x) => canon(x) === canon(name)) ? 'A'
        : ((m.teamB || []).some((x) => canon(x) === canon(name)) ? 'B' : null);
      if (t.played) {
        const rating = m.ratings[canon(name)] ?? null;
        let medal = medalFor(m, name);
        upsertPerf.run(pid, m.id, t.goals, t.assists, t.injuries, t.star ? 1 : 0,
          t.result, team, rating, medal);
        stats.performancesUpserted++;
      }
    });
    void playedAny;
  }
  // roster pass: anyone in a match team with a rating gets a performance
  for (const m of matches) {
    const resultFor = (team) => {
      if (m.scoreA == null) return null;
      if (m.scoreA === m.scoreB) return 'D';
      return (team === 'A') === (m.scoreA > m.scoreB) ? 'W' : 'L';
    };
    for (const [team, list] of [['A', m.teamA], ['B', m.teamB]]) {
      for (const nm of list || []) {
        if (['فريق الهندسة المدني المسائي', 'جايبين لواعيب مو وياهم حتى يفوزون'].includes(nm)) continue;
        const pid = ensurePlayer(nm);
        const rating = m.ratings[canon(nm)];
        if (rating == null) continue;
        const exists = db.prepare('SELECT id FROM performances WHERE playerId = ? AND matchId = ?').get(pid, m.id);
        if (!exists) {
          upsertPerf.run(pid, m.id, 0, 0, 0, 0, resultFor(team), team, rating, medalFor(m, nm));
          stats.performancesUpserted++;
        }
      }
    }
  }
  // prune empty players (no stats and no performances), but never match-only players with performances
  const empties = db.prepare(`SELECT p.id FROM players p
    WHERE (p.goals IS NULL OR p.goals = 0) AND (p.assists IS NULL OR p.assists = 0)
    AND (p.played IS NULL OR p.played = 0)
    AND NOT EXISTS (SELECT 1 FROM performances pf WHERE pf.playerId = p.id)`).all();
  for (const e of empties) {
    db.prepare('DELETE FROM players WHERE id = ?').run(e.id);
    stats.pruned++;
  }
  stats.players = db.prepare('SELECT COUNT(*) n FROM players').get().n;
  setMeta('lastSyncAt', new Date().toISOString());
  return stats;
}

module.exports = { syncFromNotion, PLAYERS_DB, MATCHES_DB };
