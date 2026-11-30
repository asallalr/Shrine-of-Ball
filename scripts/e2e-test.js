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

  console.log('\nALL TESTS PASSED');
  process.exit(0);
})().catch((e) => { console.error('FAIL:', e.message); process.exit(1); });
