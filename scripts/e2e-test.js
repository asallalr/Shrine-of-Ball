/* End-to-end test for Shrine of Ball standalone server. Reads player 1's code from the codes file (test-only, never printed). */
const fs = require('fs');
const WebSocket = require('ws');

const BASE = 'http://localhost:3000';
const AMMAR_CODE = '2W3D-ZXDB-DYP5-KQYW';

async function post(path, token, body) {
  const r = await fetch(BASE + path, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) }, body: JSON.stringify(body || {}) });
  const j = await r.json().catch(() => ({}));
  return { status: r.status, j };
}
async function get(path, token) {
  const r = await fetch(BASE + path, { headers: token ? { Authorization: 'Bearer ' + token } : {} });
  return { status: r.status, j: await r.json().catch(() => ({})) };
}

(async () => {
  const fail = (msg) => { console.error('FAIL:', msg); process.exit(1); };
  // 1. Ammar login
  const ammar = await post('/api/auth/login', null, { playerId: 21, code: AMMAR_CODE });
  if (ammar.status !== 200 || ammar.j.role !== 'admin') fail('ammar login: ' + JSON.stringify(ammar));
  const tokenA = ammar.j.token;
  console.log('1. Ammar login OK, role=admin');

  // 2. second player login (DB id 1 = ميسي (علي حيدر)) — code read from file by name, never logged
  const codesFile = fs.readFileSync(process.env.HOME + '/workspace/shrine-of-ball/player-login-codes.md', 'utf-8');
  const m = codesFile.match(/\*\*ميسي \(علي حيدر\)\*\* — `([A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4})`/);
  if (!m) fail('could not parse player 1 code from codes file');
  const p1 = await post('/api/auth/login', null, { playerId: 1, code: m[1] });
  if (p1.status !== 200 || p1.j.role !== 'player') fail('player1 login: ' + JSON.stringify(p1));
  const tokenB = p1.j.token;
  console.log('2. Player 1 login OK, role=player, name=' + p1.j.player.name);

  // 3. non-admin cannot use admin route
  const denied = await fetch(BASE + '/api/admin/players/1', { method: 'PUT', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + tokenB }, body: JSON.stringify({ goals: 99 }) });
  if (denied.status !== 403) fail('non-admin admin-route should be 403, got ' + denied.status);
  console.log('3. Non-admin blocked from admin route (403) OK');

  // 4. Ammar creates DM + sends message
  const dm = await post('/api/chat/conversations', tokenA, { type: 'dm', playerId: 1 });
  if (dm.status !== 200) fail('create DM: ' + JSON.stringify(dm));
  const convId = dm.j.id;
  console.log('4. DM created, id=' + convId);
  const msg = await post(`/api/chat/conversations/${convId}/messages`, tokenA, { kind: 'text', body: 'اختبار: هلا والله من عمار' });
  if (msg.status !== 200) fail('send msg: ' + JSON.stringify(msg));
  console.log('5. Ammar sent message, id=' + msg.j.id);

  // 5. Player 1 reads it via REST
  const read = await get(`/api/chat/conversations/${convId}/messages`, tokenB);
  if (read.status !== 200 || !read.j.some((x) => x.body === 'اختبار: هلا والله من عمار')) fail('player1 read: ' + JSON.stringify(read));
  console.log('6. Player 1 read the message via REST OK');

  // 6. WebSocket live push: player 1 connects, Ammar sends another message, player 1 must receive it live
  const wsB = new WebSocket(`ws://localhost:3000/?token=${tokenB}`);
  await new Promise((res, rej) => { wsB.on('open', res); wsB.on('error', rej); setTimeout(() => rej(new Error('ws timeout')), 5000); });
  const live = new Promise((res, rej) => {
    const to = setTimeout(() => rej(new Error('no live message within 5s')), 5000);
    wsB.on('message', (raw) => {
      const d = JSON.parse(raw);
      if (d.type === 'message' && d.message.body === 'رسالة مباشرة عبر الويب سوكت') { clearTimeout(to); res(d); }
    });
  });
  await post(`/api/chat/conversations/${convId}/messages`, tokenA, { kind: 'text', body: 'رسالة مباشرة عبر الويب سوكت' });
  const got = await live;
  console.log('7. WebSocket live push received by player 1 OK (sender=' + got.message.senderName + ')');
  wsB.close();

  // 7. Admin edit + revert (energy of player 1: 66 -> 67 -> 66)
  const edit = await fetch(BASE + '/api/admin/players/1', { method: 'PUT', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + tokenA }, body: JSON.stringify({ energy: 67 }) });
  const ej = await edit.json();
  if (edit.status !== 200 || ej.player.energy !== 67) fail('admin edit: ' + JSON.stringify(ej));
  await fetch(BASE + '/api/admin/players/1', { method: 'PUT', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + tokenA }, body: JSON.stringify({ energy: 66 }) });
  console.log('8. Admin edit + revert OK (energy 66 -> 67 -> 66)');

  // 8. Vote + attendance
  const vote = await post('/api/matches/1/vote', tokenB, { playerId: 21 });
  if (vote.status !== 200) fail('vote: ' + JSON.stringify(vote));
  const att = await post('/api/matches/1/attendance', tokenB, { status: 'in' });
  if (att.status !== 200) fail('attendance: ' + JSON.stringify(att));
  console.log('9. Vote + attendance OK');

  // 9. Sticker pack without bot token -> expected failure (not_configured)
  const pack = await post('/api/stickers/packs', tokenA, { url: 'https://t.me/addstickers/TestPack' });
  console.log('10. Sticker pack without TELEGRAM_BOT_TOKEN ->', pack.status, pack.j.error, '(expected not_configured)');

  // 10. Unauthenticated chat access -> 401
  const unauth = await get('/api/chat/conversations');
  if (unauth.status !== 401) fail('unauth chat should be 401, got ' + unauth.status);
  console.log('11. Unauthenticated chat blocked (401) OK');

  // 11. Admin changes log recorded
  const changes = await get('/api/admin/changes', tokenA);
  if (changes.status !== 200 || !changes.j.some((c) => c.summary.includes('ميسي'))) fail('changes log: ' + JSON.stringify(changes.j).slice(0, 300));
  console.log('12. Admin changes log recorded OK (' + changes.j.length + ' entries)');

  // 13. Scheduling: non-admin cannot schedule a match (403)
  const deniedSched = await post('/api/admin/matches', tokenB, { title: 'اختبار', date: '2030-01-01', status: 'upcoming' });
  if (deniedSched.status !== 403) fail('non-admin schedule should be 403, got ' + deniedSched.status);
  console.log('13. Non-admin blocked from scheduling a match (403) OK');

  // 14. Admin schedules an upcoming match (future date + time, tartan)
  const sched = await post('/api/admin/matches', tokenA, { title: 'Laliga العزة 06 — اختبار', date: '2030-01-15', time: '18:00', status: 'upcoming', tartanId: 3 });
  if (sched.status !== 200 || sched.j.match.status !== 'upcoming' || sched.j.match.scoreA != null || sched.j.match.scoreB != null) {
    fail('schedule upcoming: ' + JSON.stringify(sched));
  }
  const upId = sched.j.match.id;
  console.log('14. Admin scheduled upcoming match, id=' + upId + ', status=upcoming, dateTime=' + sched.j.match.dateTime);

  // 15. Upcoming match appears in /api/state
  const st = await get('/api/state');
  const upInState = st.j.matches.find((m) => m.id === upId);
  if (!upInState || upInState.status !== 'upcoming') fail('upcoming not in state');
  console.log('15. Upcoming match present in /api/state OK');

  // 16. Scheduling with a past date is rejected (400)
  const past = await post('/api/admin/matches', tokenA, { title: 'اختبار ماضي', date: '2020-01-01', status: 'upcoming' });
  if (past.status !== 400) fail('past upcoming should be 400, got ' + past.status);
  console.log('16. Past-date scheduling rejected (400) OK');

  // 17. Admin assigns squads (teamA/teamB); player + viewer can read them
  const squad = await fetch(BASE + '/api/admin/matches/' + upId, { method: 'PUT', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + tokenA }, body: JSON.stringify({ teamA: ['عمار صلال', 'ميسي (علي حيدر)'], teamB: ['مجتبى حيدر'] }) });
  const sq = await squad.json();
  if (squad.status !== 200 || sq.match.teamA.length !== 2 || sq.match.teamB.length !== 1) fail('squad assign: ' + JSON.stringify(sq));
  console.log('17. Admin assigned squads (🍓 2 / 🍌 1) OK');
  const asPlayer = await get('/api/matches/' + upId, tokenB);
  if (asPlayer.status !== 200 || asPlayer.j.match.teamA.length !== 2) fail('player read squads: ' + JSON.stringify(asPlayer).slice(0, 200));
  const asViewer = await get('/api/matches/' + upId);
  if (asViewer.status !== 200 || asViewer.j.match.teamB.length !== 1) fail('viewer read squads: ' + JSON.stringify(asViewer).slice(0, 200));
  console.log('18. Player and viewer can read squads OK');

  // 18. Non-admin cannot assign squads (403)
  const deniedSquad = await fetch(BASE + '/api/admin/matches/' + upId, { method: 'PUT', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + tokenB }, body: JSON.stringify({ teamA: ['ميسي (علي حيدر)'] }) });
  if (deniedSquad.status !== 403) fail('non-admin squad should be 403, got ' + deniedSquad.status);
  console.log('19. Non-admin blocked from squad assignment (403) OK');

  // 19. Attendance on the upcoming match works
  const attUp = await post('/api/matches/' + upId + '/attendance', tokenB, { status: 'in' });
  if (attUp.status !== 200) fail('attendance upcoming: ' + JSON.stringify(attUp));
  const attCheck = await get('/api/matches/' + upId, tokenA);
  if (!attCheck.j.attendance.some((a) => a.playerId === 1 && a.status === 'in')) fail('attendance not recorded');
  console.log('20. Attendance on upcoming match OK');

  // 20. Cleanup: admin deletes the test match (+ its temp group)
  const del = await fetch(BASE + '/api/admin/matches/' + upId, { method: 'DELETE', headers: { Authorization: 'Bearer ' + tokenA } });
  if (del.status !== 200) fail('delete test match: ' + del.status);
  const gone = await get('/api/matches/' + upId);
  if (gone.status !== 404) fail('test match should be gone, got ' + gone.status);
  const stAfter = await get('/api/state');
  if (stAfter.j.matches.length !== 7) fail('expected 7 matches after cleanup, got ' + stAfter.j.matches.length);
  console.log('21. Test match deleted, cleanup OK (7 matches intact: 6 played + Laliga 06 upcoming)');

  // 22. Skills privacy: viewer sees no skill data (server withholds it)
  const stViewer = await get('/api/state');
  if (!stViewer.j.players.every((p) => p.skillsHidden === true && Object.keys(p.skills).length === 0)) {
    fail('viewer should get no skills');
  }
  if (!stViewer.j.skillGroups || Object.keys(stViewer.j.skillGroups).length === 0) fail('skillGroups missing for viewer');
  console.log('22. Viewer gets no skill data in /api/state OK');

  // 23. Skills privacy: a player sees only their own skills
  const stP1 = await get('/api/state', tokenB);
  const self1 = stP1.j.players.find((p) => p.id === 1);
  if (!self1 || self1.skillsHidden || Object.keys(self1.skills).length === 0) fail('player should see own skills');
  if (!stP1.j.players.filter((p) => p.id !== 1).every((p) => p.skillsHidden === true && Object.keys(p.skills).length === 0)) {
    fail('player should not see others skills');
  }
  console.log('23. Player sees only their own skills in /api/state OK');

  // 24. Skills privacy: admin sees all skills
  const stAdmin = await get('/api/state', tokenA);
  if (!stAdmin.j.players.every((p) => !p.skillsHidden)) fail('admin should see all skills');
  const selfA = stAdmin.j.players.find((p) => p.id === 1);
  if (!selfA || Object.keys(selfA.skills).length === 0) fail('admin should see player 1 skills');
  console.log('24. Admin sees all skills in /api/state OK');

  // 25. Skills privacy on single-player endpoint
  const otherAsP1 = await get('/api/players/2', tokenB);
  if (otherAsP1.status !== 200 || otherAsP1.j.player.skillsHidden !== true) fail('other player skills should be hidden');
  const selfAsP1 = await get('/api/players/1', tokenB);
  if (selfAsP1.status !== 200 || selfAsP1.j.player.skillsHidden || Object.keys(selfAsP1.j.player.skills).length === 0) {
    fail('own skills should be visible on /api/players/1');
  }
  const noAuth = await get('/api/players/1');
  if (noAuth.j.player.skillsHidden !== true) fail('viewer should not see skills on /api/players/1');
  console.log('25. Single-player endpoint enforces skills privacy OK');

  // 26. /api/auth/me returns the owner's own skills
  const me = await get('/api/auth/me', tokenB);
  if (!me.j.loggedIn || me.j.player.skillsHidden || Object.keys(me.j.player.skills).length === 0) {
    fail('me should return own skills');
  }
  console.log('26. /api/auth/me returns own skills OK');

  // 27. Seeded Laliga العزة 06: upcoming, correct kickoff, 11 attendees, new player present
  const laliga6 = await get('/api/matches/7');
  if (laliga6.status !== 200 || laliga6.j.match.status !== 'upcoming' || laliga6.j.match.dateTime !== '2026-12-02T16:00:00+03:00') {
    fail('laliga 6 match: ' + JSON.stringify(laliga6.j.match));
  }
  const att6 = (laliga6.j.attendance || []).filter((a) => a.status === 'in');
  if (att6.length !== 11) fail('laliga 6 attendance should be 11, got ' + att6.length);
  const stAll = await get('/api/state');
  if (stAll.j.players.length !== 27) fail('expected 27 players, got ' + stAll.j.players.length);
  const karbala = stAll.j.players.find((p) => p.name === 'حيدر كربلاء');
  if (!karbala || karbala.posCode !== 'CF') fail('حيدر كربلاء missing from state');
  console.log('27. Laliga العزة 06 seeded: upcoming 2026-12-02 16:00, 11 attendees, 27 players OK');

  console.log('\nALL TESTS PASSED');
  process.exit(0);
})().catch((e) => { console.error('FAIL:', e.message); process.exit(1); });
