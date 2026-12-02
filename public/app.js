/* Shrine of Ball — standalone client SPA. Arabic RTL, FC27 theme. */
'use strict';
const $ = (s, el) => (el || document).querySelector(s);
const $$ = (s, el) => [...(el || document).querySelectorAll(s)];
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const S = {
  data: null, me: null, viewer: false, view: 'home', param: null,
  convs: [], currentConv: null, messages: [], packs: [], gifs: [],
  ws: null, call: null, onb: { step: 'role', team: null, playerId: null },
  lbMetric: 'goals', picker: null, recording: null, theme: localStorage.getItem('sb-theme') || 'dark',
  cdTimer: null,
};
document.documentElement.dataset.theme = S.theme;

function toast(msg) {
  const t = $('#toast'); t.textContent = msg; t.classList.remove('hidden');
  clearTimeout(t._t); t._t = setTimeout(() => t.classList.add('hidden'), 3200);
}

/* ---------- API ---------- */
function token() { return localStorage.getItem('sb-token'); }
async function api(path, opts = {}) {
  const res = await fetch(path, {
    ...opts,
    headers: { 'Content-Type': 'application/json', ...(token() ? { Authorization: 'Bearer ' + token() } : {}), ...(opts.headers || {}) },
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || ('HTTP ' + res.status));
  return body;
}
async function loadState() {
  S.data = await api('/api/state');
}

/* ---------- WebSocket (live chat + call signalling) ---------- */
function connectWS() {
  const t = token();
  if (!t || S.ws) return;
  const ws = new WebSocket((location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/?token=' + encodeURIComponent(t));
  S.ws = ws;
  ws.onmessage = (ev) => {
    let m; try { m = JSON.parse(ev.data); } catch { return; }
    if (m.type === 'message') {
      if (S.view === 'chat' && S.currentConv === m.conversationId) {
        S.messages.push(m.message); renderMessages();
      } else {
        toast('💬 ' + (m.message.senderName || 'لاعب') + ': ' + (m.message.kind === 'text' ? m.message.body : m.message.kind === 'voice' ? '🎤 رسالة صوتية' : '📎 ' + m.message.kind));
      }
      loadConvs();
    } else if (m.type === 'state-changed') {
      loadState().then(render);
    } else if (m.type === 'call-signal' || m.type === 'call-peers') {
      Call.onSignal(m);
    }
  };
  ws.onclose = () => { S.ws = null; setTimeout(connectWS, 4000); };
}
function wsSend(obj) { if (S.ws && S.ws.readyState === 1) S.ws.send(JSON.stringify(obj)); }

/* ---------- jersey glyphs (cut literally from the font specimen) ---------- */
function glyphHTML(text, folder) {
  return String(text || '').toUpperCase().split('').map((ch) => {
    if (ch === ' ') return '<span style="display:inline-block;width:.4em"></span>';
    if (!/[A-Z0-9]/.test(ch)) return '';
    return `<img src="/assets/${folder}/${ch}.png" alt="${ch}">`;
  }).join('');
}
function jerseyHTML(player, small) {
  const name = player.jerseyName || (player.name || '').toUpperCase();
  const num = String(player.jerseyNumber == null ? '' : player.jerseyNumber);
  return `<div class="jersey${small ? ' small' : ''}">
    <img class="shirt" src="/assets/jersey-blank.png" alt="jersey">
    <div class="jname">${glyphHTML(name, 'glyphs')}</div>
    <div class="jnum">${glyphHTML(num, 'glyphs-gold')}</div>
  </div>`;
}
function posColor(code) {
  if (!code) return '#5d6b80';
  if (code === 'GK') return '#edb303';
  if (['CB'].includes(code)) return '#7ee7f5';
  if (['CMF', 'DMF', 'AMF', 'LMF', 'RMF'].includes(code)) return '#c8f31d';
  return '#ff6b81'; // LWF RWF SS
}
function posLabel(code) {
  return code ? `<span class="pos-label" style="background:${posColor(code)};color:#0b1220">${esc(code)}</span>` : '';
}
function footLabel(foot) {
  const r = foot === 'R', l = foot === 'L';
  const shoe = (lit) => `<span class="shoe${lit ? ' lit' : ''}"><svg viewBox="0 0 26 14"><path d="M1 11 L3 4 Q4 2 7 3 L17 6 L25 8 Q26 9 25 10 L24 12 L2 13 Z" fill="${lit ? '#c8f31d' : '#8b98a9'}"/></svg></span>`;
  return `<span class="foot-label">👟 ${shoe(r)} يمين ${shoe(l)} يسار</span>`;
}
function awardsHTML(awards) {
  const a = awards || {};
  let out = '';
  for (let i = 0; i < (a.puskas || 0); i++) out += '<img class="puskas" src="/assets/awards/puskas.png" alt="Puskás">';
  for (let i = 0; i < (a.gold || 0); i++) out += '<img src="/assets/awards/gold-medal.png" alt="gold">';
  for (let i = 0; i < (a.silver || 0); i++) out += '<img src="/assets/awards/silver-medal.png" alt="silver">';
  for (let i = 0; i < (a.bronze || 0); i++) out += '<img src="/assets/awards/bronze-medal.png" alt="bronze">';
  return out || '<span class="muted">لا جوائز بعد</span>';
}
function playerById(id) { return (S.data.players || []).find((p) => p.id === Number(id)); }
function playerByName(n) { return (S.data.players || []).find((p) => p.name === n); }
function matchById(id) { return (S.data.matches || []).find((m) => m.id === Number(id)); }
function perfFor(matchId, playerId) {
  return (S.data.performances || []).find((p) => p.matchId === Number(matchId) && p.playerId === Number(playerId));
}
function fmtDate(d) {
  if (!d) return '';
  const dt = new Date(d + 'T00:00:00');
  return isNaN(dt) ? d : dt.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
}
function fmtTime(dt) {
  if (!dt) return '';
  const d = new Date(dt);
  return isNaN(d) ? '' : d.toLocaleTimeString('ar', { hour: '2-digit', minute: '2-digit' });
}
/* ---------- upcoming matches / squads ---------- */
function isUpcoming(m) { return m && m.status === 'upcoming'; }
function playedMatches() { return (S.data.matches || []).filter((m) => !isUpcoming(m)); }
function upcomingMatches() {
  return (S.data.matches || []).filter(isUpcoming)
    .sort((a, b) => new Date(a.dateTime || a.date) - new Date(b.dateTime || b.date));
}
function nextMatch() { const up = upcomingMatches(); return up.length ? up[0] : null; }
function tartanById(id) { return (S.data.tartans || []).find((t) => t.id === Number(id)); }
function kickoffDate(m) { return new Date(m.dateTime || (m.date + 'T00:00:00')); }
function countdownText(m) {
  const diff = kickoffDate(m) - Date.now();
  if (diff <= 0) return '⏰ حان وقت المباراة!';
  const s = Math.floor(diff / 1000);
  const days = Math.floor(s / 86400);
  const hours = Math.floor((s % 86400) / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const secs = s % 60;
  const u = (v, l) => `<span class="digi-unit"><span class="digi-num">${String(v).padStart(2, '0')}</span><span class="digi-lab">${l}</span></span>`;
  return `<span class="digi-clock">${u(days, 'يوم')}<span class="digi-sep">:</span>${u(hours, 'ساعة')}<span class="digi-sep">:</span>${u(mins, 'دقيقة')}<span class="digi-sep">:</span>${u(secs, 'ثانية')}</span>`;
}
function updateCountdown() {
  const el = $('#next-countdown') || $('#match-countdown');
  if (!el) return;
  const m = matchById(Number(el.dataset.mid));
  if (m) el.innerHTML = countdownText(m);
}
function medalNames(list, cls, label) {
  return (list || []).map((n) => `<span class="medal-tag ${cls}">${label} ${esc(n)}</span>`).join(' ');
}

/* ---------- Kut map SVG (Tigris per Google course; only the 3 tartan pins) ---------- */
const TARTAN_POS = { 'العزة': [410, 593], 'الهورة': [440, 357], 'ليفربول': [550, 152] };
function tartanXY(t) {
  if (TARTAN_POS[t.name]) return TARTAN_POS[t.name];
  const x = Math.round(((t.lng - 45.78) / 0.08) * 1000);
  const y = Math.round(((32.55 - t.lat) / 0.09) * 760);
  return [Math.max(20, Math.min(980, x)), Math.max(20, Math.min(740, y))];
}
function kutMapSVG(adminMode) {
  const pins = (S.data.tartans || []).map((t) => {
    const [x, y] = tartanXY(t);
    return `<g class="map-pin" data-tartan="${t.id}">
      <circle cx="${x}" cy="${y}" r="17" fill="#c8f31d" stroke="#05080f" stroke-width="3"/>
      <text x="${x}" y="${y + 5}" text-anchor="middle">⚽</text>
      <text class="pin-label" x="${x}" y="${y + 36}" text-anchor="middle">${esc(t.name)}</text>
    </g>`;
  }).join('');
  return `<svg viewBox="0 0 1000 760" role="img" aria-label="خريطة الكوت">
  <rect width="1000" height="760" fill="#0a1626"/>
  <!-- street grid: west district -->
  <g stroke="#233148" stroke-width="2" opacity="0.7">
    <path d="M60 90 H330 M60 140 H330 M60 190 H320 M60 240 H300 M60 290 H320 M60 340 H330"/>
    <path d="M110 60 V360 M170 60 V360 M230 60 V360 M290 60 V360"/>
  </g>
  <!-- street grid: east district -->
  <g stroke="#233148" stroke-width="2" opacity="0.7">
    <path d="M700 620 H950 M700 660 H950 M700 700 H950 M740 420 H960 M740 470 H960 M740 520 H960"/>
    <path d="M750 400 V740 M810 400 V740 M870 400 V740 M930 400 V740"/>
  </g>
  <!-- street grid: north-east -->
  <g stroke="#233148" stroke-width="2" opacity="0.6">
    <path d="M560 40 H940 M560 80 H940 M560 120 H940 M560 160 H940"/>
    <path d="M620 20 V180 M700 20 V180 M780 20 V180 M860 20 V180"/>
  </g>
  <!-- main roads -->
  <g stroke="#3a4f75" stroke-width="5" fill="none">
    <path d="M60 190 H700"/><path d="M110 60 V740"/><path d="M700 620 H950"/>
  </g>
  <!-- street labels -->
  <g fill="#7d8ea0" font-size="13" font-family="sans-serif">
    <text x="70" y="82">شارع الفتاح</text><text x="70" y="132">25</text><text x="70" y="182">قيادة الشرطة</text>
    <text x="120" y="232">31/303</text><text x="70" y="282">37</text><text x="70" y="332">40</text>
    <text x="720" y="612">10</text><text x="720" y="652">الكورنيش</text><text x="720" y="692">المجلس البلدي</text>
    <text x="760" y="412">الكفاح</text>
  </g>
  <!-- Tigris (main channel) -->
  <path d="M180 -10 C 220 60, 300 120, 315 210 C 325 270, 330 320, 345 380 C 360 440, 420 470, 500 500 C 580 530, 640 560, 665 520 C 690 480, 700 420, 695 350 C 690 290, 660 240, 600 215 C 560 200, 540 170, 570 120 C 600 75, 700 40, 820 -10"
    fill="none" stroke="#4fb7d9" stroke-width="26" stroke-linecap="round" opacity="0.95"/>
  <path d="M180 -10 C 220 60, 300 120, 315 210 C 325 270, 330 320, 345 380 C 360 440, 420 470, 500 500 C 580 530, 640 560, 665 520 C 690 480, 700 420, 695 350 C 690 290, 660 240, 600 215 C 560 200, 540 170, 570 120 C 600 75, 700 40, 820 -10"
    fill="none" stroke="#7ee7f5" stroke-width="14" stroke-linecap="round" opacity="0.9"/>
  <!-- southern channel -->
  <path d="M350 430 C 420 500, 480 560, 540 620 C 570 650, 590 690, 600 770"
    fill="none" stroke="#4fb7d9" stroke-width="10" stroke-linecap="round" opacity="0.85"/>
  <text x="400" y="300" fill="#7ee7f5" font-size="15" font-weight="700" transform="rotate(72 400 300)">نهر دجلة</text>
  ${pins}
  ${adminMode ? '<text x="500" y="742" fill="#8b98a9" font-size="12" text-anchor="middle">وضع الأدمن: اضغط على الخريطة لإضافة تارتان جديد</text>' : ''}
  </svg>`;
}

/* ---------- router / shell ---------- */
function go(hash) { location.hash = hash; }
function currentRoute() {
  const h = location.hash.replace(/^#\/?/, '');
  const [view, param] = h.split('/');
  return { view: view || 'home', param: param || null };
}
function render() {
  if (S.cdTimer) { clearInterval(S.cdTimer); S.cdTimer = null; }
  const { view, param } = currentRoute();
  S.view = view; S.param = param;
  const app = $('#app');
  if (!S.data) { app.innerHTML = '<div class="section"><p class="muted">جارٍ التحميل…</p></div>'; return; }
  if (!S.me && !S.viewer) { app.innerHTML = onboardingHTML(); bindOnboarding(); return; }
  let html = topbarHTML();
  if (view === 'home') html += homeHTML();
  else if (view === 'players') html += playersHTML();
  else if (view === 'player') html += playerHTML(param);
  else if (view === 'matches') html += matchesHTML();
  else if (view === 'match') html += matchHTML(param);
  else if (view === 'leaderboard') html += leaderboardHTML();
  else if (view === 'map') html += mapHTML();
  else if (view === 'chat') html += chatListHTML();
  else if (view === 'room') html += chatRoomHTML(param);
  else if (view === 'account') html += accountHTML();
  else html += homeHTML();
  html += tabbarHTML();
  app.innerHTML = html;
  afterRender();
}
function afterRender() {
  const cd = $('#next-countdown') || $('#match-countdown');
  if (cd) {
    updateCountdown();
    S.cdTimer = setInterval(updateCountdown, 1000);
  }
  const themeBtn = $('#theme-btn');
  if (themeBtn) themeBtn.onclick = () => {
    S.theme = S.theme === 'dark' ? 'light' : 'dark';
    localStorage.setItem('sb-theme', S.theme);
    document.documentElement.dataset.theme = S.theme;
    render();
  };
  const outBtn = $('#logout-btn');
  if (outBtn) outBtn.onclick = async () => {
    try { await api('/api/auth/logout', { method: 'POST' }); } catch {}
    localStorage.removeItem('sb-token');
    localStorage.removeItem('sb-role');
    S.me = null; S.viewer = false;
    if (S.ws) { S.ws.close(); S.ws = null; }
    go('#/home'); render();
  };
  if (S.view === 'room' && S.currentConv) loadMessages(S.currentConv);
  if (S.view === 'chat') loadConvs();
  if (S.view === 'account') bindAccount();
  if (S.view === 'match') bindMatchActions();
}
function topbarHTML() {
  const name = S.me ? S.me.player.name : 'ضيف (مشاهدة فقط)';
  const admin = S.me && S.me.role === 'admin';
  return `<header class="topbar">
    <span class="brand">SHRINE <b>OF BALL</b></span>
    ${admin ? '<span class="admin-badge">ADMIN</span>' : ''}
    <span class="spacer"></span>
    <span class="muted" style="font-size:12px">${esc(name)}</span>
    <button class="chipbtn" id="theme-btn" title="تبديل المظهر">${S.theme === 'dark' ? '☀️ فاتح' : '🌑 داكن'}</button>
  </header>`;
}
function tabbarHTML() {
  const tabs = [
    ['home', '🏠', 'الرئيسية'], ['players', '👕', 'اللاعبون'], ['matches', '⚽', 'المباريات'],
    ['leaderboard', '🏆', 'الترتيب'], ['map', '🗺️', 'الخريطة'], ['chat', '💬', 'الشات'], ['account', '👤', 'حسابي'],
  ];
  return `<nav class="tabbar">${tabs.map(([v, ic, lb]) =>
    `<button class="${S.view === v || (v === 'chat' && S.view === 'room') ? 'on' : ''}" onclick="location.hash='#/${v}'"><span class="ic">${ic}</span>${lb}</button>`).join('')}</nav>`;
}

/* ---------- onboarding ---------- */
function onboardingHTML() {
  const o = S.onb;
  if (o.step === 'role') return `<div class="onb">
    <h1>SHRINE <span>OF BALL</span></h1>
    <p class="sub">معبد الكرة — FC Strawnana • الكوت • موسم 2026–2027</p>
    <button class="choice" onclick="window.__onbRole('viewer')"><b>👀 مشاهد</b><span>أدخل للمشاهدة فقط — بدون تسجيل دخول</span></button>
    <button class="choice" onclick="window.__onbRole('player')"><b>⚽ لاعب</b><span>سجّل دخولك بكودك الخاص لتعديل ملفك والمشاركة بالشات</span></button>
  </div>`;
  if (o.step === 'team') return `<div class="onb">
    <h1>اختر فريقك</h1><p class="sub">فريق واحد فقط في المجموعة</p>
    <button class="choice" onclick="window.__onbTeam()"><b>🍌 FC Strawnana</b><span>الفريق الوحيد — اضغط للمتابعة</span></button>
    <button class="btn ghost" onclick="window.__onbBack('role')">رجوع</button>
  </div>`;
  if (o.step === 'pick') return `<div class="onb">
    <h1>من أنت؟</h1><p class="sub">اختر بطاقتك من اللاعبين الـ 26</p>
    <div class="pick-grid">${S.data.players.map((p) => `
      <div class="pick-card" onclick="window.__onbPick(${p.id})">
        <b>${esc(p.name)}</b><br><span class="muted">${posLabel(p.posCode)} ${p.jerseyName || ''} ${p.jerseyNumber ?? ''}</span>
      </div>`).join('')}
    </div>
    <br><button class="btn ghost" onclick="window.__onbBack('team')">رجوع</button>
  </div>`;
  const p = playerById(o.playerId);
  return `<div class="onb">
    <h1>أدخل كودك</h1>
    <p class="sub">الكود الخاص بـ <b>${esc(p ? p.name : '')}</b> — 16 حرفاً (الشرطات اختيارية)</p>
    <div class="field"><input id="onb-code" class="code-input" maxlength="19" placeholder="XXXX-XXXX-XXXX-XXXX" autocomplete="off"></div>
    <p id="onb-err" class="err"></p>
    <button class="btn" onclick="window.__onbLogin()">دخول ⚽</button>
    <br><br><button class="btn ghost" onclick="window.__onbBack('pick')">رجوع</button>
  </div>`;
}
function bindOnboarding() {
  const inp = $('#onb-code');
  if (inp) { inp.focus(); inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') window.__onbLogin(); }); }
}
window.__onbRole = (role) => {
  if (role === 'viewer') { S.viewer = true; localStorage.setItem('sb-role', 'viewer'); render(); return; }
  S.onb.step = 'team'; render();
};
window.__onbTeam = () => { S.onb.step = 'pick'; render(); };
window.__onbPick = (id) => { S.onb.playerId = id; S.onb.step = 'code'; render(); };
window.__onbBack = (step) => { S.onb.step = step; render(); };
window.__onbLogin = async () => {
  const code = ($('#onb-code')?.value || '').trim();
  const err = $('#onb-err');
  try {
    const r = await api('/api/auth/login', { method: 'POST', body: JSON.stringify({ playerId: S.onb.playerId, code }) });
    localStorage.setItem('sb-token', r.token);
    localStorage.removeItem('sb-role');
    S.me = r; S.viewer = false;
    connectWS();
    toast('أهلاً ' + r.player.name + ' ⚽');
    go('#/home'); render();
  } catch (e) {
    if (err) err.textContent = 'الكود غير صحيح — جرّب مرة أخرى';
  }
};

/* ---------- home ---------- */
function homeHTML() {
  const d = S.data;
  const latest = playedMatches()[0];
  const next = nextMatch();
  const topScorers = [...d.players].sort((a, b) => (b.goals - a.goals) || (b.assists - a.assists)).slice(0, 3);
  const topEnergy = [...d.players].filter((p) => p.energy != null).sort((a, b) => b.energy - a.energy).slice(0, 3);
  const totalGoals = d.players.reduce((s, p) => s + (p.goals || 0), 0);
  const totalAssists = d.players.reduce((s, p) => s + (p.assists || 0), 0);
  const playedCount = playedMatches().length;
  return `
  <section class="hero cut">
    <h1>SHRINE <span>OF BALL</span></h1>
    <div class="hero-label">FC STRAWNANA • الكوت • موسم 2026–2027</div>
    <div class="hero-stats">
      <div class="hero-stat"><div class="v">${d.players.length}</div><div class="k">لاعب</div></div>
      <div class="hero-stat"><div class="v">${playedCount}</div><div class="k">مباراة لُعبت</div></div>
      <div class="hero-stat"><div class="v">${totalGoals}</div><div class="k">هدف</div></div>
      <div class="hero-stat"><div class="v">${totalAssists}</div><div class="k">صناعة</div></div>
    </div>
  </section>

  ${next ? `<section class="section"><div class="section-title">📅 المباراة القادمة</div>
    <button class="match-row" onclick="location.hash='#/match/${next.id}'">
      <div><div class="title">${esc(next.title)}</div>
      <div class="teams">${esc(next.teamAName)} × ${esc(next.teamBName)} • ${fmtDate(next.date)} ${fmtTime(next.dateTime)}${tartanById(next.tartanId) ? ' • 📍 ' + esc(tartanById(next.tartanId).name) : ''}</div></div>
      <div class="score" id="next-countdown" data-mid="${next.id}" style="font-size:17px">${countdownText(next)}</div>
    </button>
  </section>` : ''}

  ${latest ? `<section class="section"><div class="section-title">🔥 آخر مباراة</div>
    <button class="match-row" onclick="location.hash='#/match/${latest.id}'">
      <div><div class="title">${esc(latest.title)}</div><div class="teams">${esc(latest.teamAName)} × ${esc(latest.teamBName)} • ${fmtDate(latest.date)}</div></div>
      <div class="score">${latest.scoreA ?? '–'} – ${latest.scoreB ?? '–'}</div>
    </button>
    <div class="row" style="margin-top:8px">
      ${medalNames(latest.gold, '', '🥇')}
      ${medalNames(latest.silver, 'silver', '🥈')}
      ${medalNames(latest.bronze, 'bronze', '🥉')}
      ${medalNames(latest.puskas, 'puskas', '🏆 بوشكاش')}
    </div>
  </section>` : ''}

  <section class="section"><div class="section-title">⚽ الهدافون</div>
    <div class="pgrid">${topScorers.map((p) => futCardHTML(p)).join('')}</div>
  </section>

  <section class="section"><div class="section-title">⚡ أعلى طاقة</div>
    <div class="pgrid">${topEnergy.map((p) => futCardHTML(p)).join('')}</div>
  </section>

  <section class="section"><div class="section-title">🗺️ خريطة الكوت</div>
    <div class="map-wrap cut">${kutMapSVG(false)}</div>
    <br><button class="btn ghost" onclick="location.hash='#/map'">فتح الخريطة كاملة</button>
  </section>

  <section class="section"><div class="section-title">🏆 الترتيب السريع</div>
    <div id="home-lb">${leaderboardRows('goals', 5)}</div>
    <br><button class="btn ghost" onclick="location.hash='#/leaderboard'">الترتيب الكامل</button>
  </section>`;
}
function futCardHTML(p) {
  const perfs = (S.data.performances || []).filter((x) => x.playerId === p.id);
  const rated = perfs.filter((x) => x.rating != null);
  const avg = rated.length ? (rated.reduce((s, x) => s + x.rating, 0) / rated.length).toFixed(1) : '–';
  const inj = perfs.reduce((s, x) => s + (x.injuries || 0), 0);
  const played = p.played ?? perfs.length;
  const contrib = (p.goals || 0) + (p.assists || 0);
  return `<div class="fut cut" onclick="location.hash='#/player/${p.id}'">
    <div class="energy"><div class="v">${p.energy ?? '–'}</div><div class="k">الطاقة</div></div>
    <div class="pos">${esc(p.posCode || '')}</div>
    ${jerseyHTML(p, true)}
    <div class="pname">${esc(p.name)}</div>
    <div class="hero-stats">
      <div class="stat-box stat-hero stat-goals"><div class="ic">⚽</div><div class="v">${p.goals || 0}</div><div class="k">أهداف</div></div>
      <div class="stat-box stat-hero stat-assists"><div class="ic">👟</div><div class="v">${p.assists || 0}</div><div class="k">صناعات</div></div>
    </div>
    <div class="stat-grid" style="margin-top:8px">
      <div class="stat-box"><div class="v">${contrib}</div><div class="k">مساهمات 🥅</div></div>
      <div class="stat-box"><div class="v">${played}</div><div class="k">مباريات 🏟️</div></div>
      <div class="stat-box"><div class="v">${avg}</div><div class="k">التقييم ⭐</div></div>
      <div class="stat-box"><div class="v">${inj}</div><div class="k">إصابات 🩼</div></div>
    </div>
  </div>`;
}

/* ---------- players ---------- */
function playersHTML() {
  const perfCount = {};
  (S.data.performances || []).forEach((x) => { perfCount[x.playerId] = (perfCount[x.playerId] || 0) + 1; });
  const sorted = [...S.data.players].sort((a, b) => (perfCount[b.id] || 0) - (perfCount[a.id] || 0));
  return `<section class="section"><div class="section-title">👕 اللاعبون — ${S.data.players.length}</div>
    <p class="section-sub">اضغط على أي بطاقة لفتح ملف اللاعب</p>
    <div class="pgrid">${sorted.map(futCardHTML).join('')}</div>
  </section>`;
}
function playerHTML(id) {
  const p = playerById(id);
  if (!p) return '<section class="section"><p>اللاعب غير موجود</p></section>';
  const perfs = (S.data.performances || []).filter((x) => x.playerId === p.id);
  const skillGroups = S.data.skillGroups || {};
  const groupAvg = (names) => {
    const vals = names.map((n) => p.skills[n]).filter((v) => typeof v === 'number');
    return vals.length ? Math.round(vals.reduce((a, b) => a + b, 0) / vals.length) : null;
  };
  const isAdmin = S.me && S.me.role === 'admin';
  const isSelf = S.me && S.me.player.id === p.id;
  return `
  <button class="backlink" onclick="location.hash='#/players'">← رجوع للاعبين</button>
  <section class="section"><div class="section-title">${esc(p.name)}</div>
    <div class="row">
      ${posLabel(p.posCode)}
      ${p.positionLine ? `<span class="muted">${esc(p.positionLine)}</span>` : ''}
      ${footLabel(p.foot)}
    </div>
  </section>
  <div class="panel cut">${jerseyHTML(p)}
    <div style="text-align:center;margin-top:8px">
      <span class="muted">الاسم على القميص: </span><b dir="ltr">${esc(p.jerseyName || '')}</b>
      <span class="muted"> • الرقم: </span><b class="num">${p.jerseyNumber ?? ''}</b>
    </div>
  </div>
  <div class="panel">
    <div class="stat-grid">
      <div class="stat-box"><div class="v">${p.energy ?? '–'}</div><div class="k">الطاقة FIFA</div></div>
      <div class="stat-box"><div class="v">${p.goals || 0}</div><div class="k">أهداف</div></div>
      <div class="stat-box"><div class="v">${p.assists || 0}</div><div class="k">أسيست</div></div>
      <div class="stat-box"><div class="v">${p.played || 0}</div><div class="k">مباريات</div></div>
      <div class="stat-box"><div class="v">${p.wins || 0}–${p.losses || 0}</div><div class="k">فوز – خسارة</div></div>
      <div class="stat-box"><div class="v">${((p.goals || 0) + (p.assists || 0))}</div><div class="k">مساهمات</div></div>
    </div>
    ${p.birthYear || p.heightCm || p.weightKg || p.idol ? `<p class="muted" style="margin-top:10px">
      ${p.birthYear ? 'سنة الميلاد: ' + p.birthYear + ' • ' : ''}${p.heightCm ? 'الطول: ' + p.heightCm + ' سم • ' : ''}${p.weightKg ? 'الوزن: ' + p.weightKg + ' كغ • ' : ''}${p.idol ? 'المثل الأعلى: ' + esc(p.idol) : ''}</p>` : ''}
  </div>
  <section class="section"><div class="section-title">🏅 الجوائز الفردية</div>
    <div class="awards cut">${awardsHTML(p.awards)}</div>
  </section>
  <section class="section"><div class="section-title">📊 المهارات</div>
    ${p.skillsHidden ? `<p class="muted">🔒 قدرات هذا اللاعب خاصة — تظهر لصاحبها فقط</p>` : ''}
    ${Object.entries(skillGroups).map(([g, names]) => {
      const avg = groupAvg(names);
      if (p.skillsHidden) {
        return `<div class="skill-group"><h5>${esc(g)}</h5>
          ${names.map((n) => `
            <div class="skill blurred"><span class="nm">${esc(n)}</span>
              <div class="bar"><i style="width:${30 + ((n.length * 7) % 60)}%"></i></div>
              <span class="vl">؟؟</span></div>`).join('')}
        </div>`;
      }
      return `<div class="skill-group"><h5>${esc(g)} ${avg != null ? `<span class="num">${avg}</span>` : ''}</h5>
        ${names.filter((n) => typeof p.skills[n] === 'number').map((n) => `
          <div class="skill"><span class="nm">${esc(n)}</span>
            <div class="bar"><i style="width:${p.skills[n]}%"></i></div>
            <span class="vl">${p.skills[n]}</span></div>`).join('')}
      </div>`;
    }).join('')}
  </section>
  <section class="section"><div class="section-title">🏟️ المباريات</div>
    ${perfs.length ? perfs.map((pf) => {
      const m = matchById(pf.matchId);
      return `<button class="match-row" onclick="location.hash='#/match/${pf.matchId}'">
        <div><div class="title">${esc(m ? m.title : 'مباراة')}</div>
        <div class="teams">${m ? fmtDate(m.date) : ''} • ${pf.result === 'W' ? 'فوز' : pf.result === 'L' ? 'خسارة' : 'تعادل'}${pf.star ? ' • ⭐ نجم المباراة' : ''}</div></div>
        <div class="score">${pf.goals}⚽ ${pf.assists}👟</div>
      </button>`;
    }).join('') : '<p class="muted">لا مباريات مسجلة بعد</p>'}
  </section>
  ${(isAdmin || isSelf) ? `<section class="section"><button class="btn" onclick="location.hash='#/account'">✏️ تعديل هذا الملف</button></section>` : ''}`;
}

/* ---------- matches ---------- */
function upcomingRowHTML(m) {
  const t = tartanById(m.tartanId);
  return `
  <button class="match-row" onclick="location.hash='#/match/${m.id}'">
    <div><div class="title">${esc(m.title)} <span class="medal-tag puskas">📅 قادمة</span></div>
    <div class="teams">${esc(m.teamAName)} × ${esc(m.teamBName)} • ${fmtDate(m.date)} ${fmtTime(m.dateTime)}${t ? ' • 📍 ' + esc(t.name) : ''}</div></div>
    <div class="score" style="font-size:15px">${countdownText(m).replace('⏳ ', '')}</div>
  </button>`;
}
function playedRowHTML(m) {
  return `
  <button class="match-row" onclick="location.hash='#/match/${m.id}'">
    <div><div class="title">${esc(m.title)}</div>
    <div class="teams">${esc(m.teamAName)} × ${esc(m.teamBName)} • ${fmtDate(m.date)}</div></div>
    <div class="score">${m.scoreA ?? '–'} – ${m.scoreB ?? '–'}</div>
  </button>`;
}
function matchesHTML() {
  const up = upcomingMatches();
  const played = playedMatches();
  return `<section class="section"><div class="section-title">⚽ المباريات — ${S.data.matches.length}</div>
    ${up.length ? `<div class="section-title" style="font-size:17px">📅 مباريات قادمة — ${up.length}</div>
    ${up.map(upcomingRowHTML).join('')}` : '<p class="muted">لا مباريات قادمة مجدولة بعد — الأدمن يجدولها من لوحة التحكم.</p>'}
    <div class="section-title" style="font-size:17px;margin-top:16px">🏟️ مباريات لُعبت — ${played.length}</div>
    ${played.map(playedRowHTML).join('')}
  </section>`;
}
function squadEditorHTML(m) {
  const assigned = {};
  (m.teamA || []).forEach((n) => { assigned[n] = 'A'; });
  (m.teamB || []).forEach((n) => { assigned[n] = 'B'; });
  return `<div class="panel"><h3>🛠️ تقسيمة الفرق (أدمن)</h3>
    <p class="muted">اختر فريق كل لاعب، ثم احفظ — التقسيمة تظهر للجميع فوراً.</p>
    ${S.data.players.map((p) => `
      <div class="prow"><b class="nm" style="flex:1">${esc(p.name)}</b>
        <select data-squad="${esc(p.name)}" style="background:var(--bg2);border:1px solid var(--line);padding:6px 8px">
          <option value="" ${!assigned[p.name] ? 'selected' : ''}>— بدون فريق</option>
          <option value="A" ${assigned[p.name] === 'A' ? 'selected' : ''}>🍓 الفراولة</option>
          <option value="B" ${assigned[p.name] === 'B' ? 'selected' : ''}>🍌 الموز</option>
        </select>
      </div>`).join('')}
    <br><button class="btn" id="save-squad">💾 حفظ التقسيمة</button>
    <p id="squad-msg" class="muted"></p>
  </div>`;
}
/* ---------- pitch map (FC27 squad view) ---------- */
function pitchLine(code) {
  if (!code) return 2; // no recorded position -> midfield
  if (code === 'GK') return 0;
  if (['CB', 'LB', 'RB', 'SWP'].includes(code)) return 1;
  if (['DMF', 'CMF', 'AMF', 'LMF', 'RMF'].includes(code)) return 2;
  return 3; // SS, LWF, RWF, CF, ST...
}
function pitchMapHTML(m) {
  const teamA = (m.teamA || []).map(playerByName).filter(Boolean);
  const teamB = (m.teamB || []).map(playerByName).filter(Boolean);
  if (!teamA.length && !teamB.length) {
    return '<p class="muted">لا لاعبين بعد — الأدمن يقسّم الفرق من الأسفل.</p>';
  }
  const linesOf = (team) => [0, 1, 2, 3].map((ln) => team.filter((p) => pitchLine(p.posCode) === ln));
  const aLines = linesOf(teamA), bLines = linesOf(teamB);
  // Team A (🍓) attacks upward from the bottom half; team B (🍌) from the top half.
  const yA = [92, 78, 64, 52], yB = [8, 22, 36, 48];
  const marker = (p, x, y, team) => {
    const mine = S.me && S.me.player.id === p.id;
    return `<div class="pitch-player ${team}" style="left:${x}%;top:${y}%">
      ${jerseyHTML(p, true)}
      <div class="pitch-name">${esc(p.jerseyName || p.name)}${mine ? ' 👈 أنت' : ''}</div>
    </div>`;
  };
  const renderLines = (lns, ys, team) => lns.map((line, li) => line.map((p, i) => {
    const x = ((i + 1) / (line.length + 1)) * 100;
    return marker(p, x, ys[li], team);
  }).join('')).join('');
  return `<div class="pitch-wrap">
    <div class="pitch-head"><span class="pitch-team a">🍓 ${esc(m.teamAName)}</span><span class="pitch-team b">🍌 ${esc(m.teamBName)}</span></div>
    <div class="pitch">
      <svg class="pitch-lines" viewBox="0 0 100 140" preserveAspectRatio="none" aria-hidden="true">
        <rect x="1" y="1" width="98" height="138" fill="none" stroke="#fff" stroke-width="0.7"/>
        <line x1="1" y1="70" x2="99" y2="70" stroke="#fff" stroke-width="0.7"/>
        <circle cx="50" cy="70" r="11" fill="none" stroke="#fff" stroke-width="0.7"/>
        <circle cx="50" cy="70" r="0.8" fill="#fff"/>
        <rect x="28" y="1" width="44" height="15" fill="none" stroke="#fff" stroke-width="0.7"/>
        <rect x="38" y="1" width="24" height="6" fill="none" stroke="#fff" stroke-width="0.7"/>
        <rect x="28" y="124" width="44" height="15" fill="none" stroke="#fff" stroke-width="0.7"/>
        <rect x="38" y="133" width="24" height="6" fill="none" stroke="#fff" stroke-width="0.7"/>
      </svg>
      ${renderLines(bLines, yB, 'b')}
      ${renderLines(aLines, yA, 'a')}
    </div>
    <p class="muted" style="text-align:center">التيشيرتات موزعة حسب مراكز اللاعبين — الحارس قرب مرماه والمهاجمون قرب خط الوسط</p>
  </div>`;
}
function upcomingMatchHTML(m) {
  const assigned = new Set([...(m.teamA || []), ...(m.teamB || [])]);
  const unassigned = S.data.players.filter((p) => !assigned.has(p.name));
  const t = tartanById(m.tartanId);
  const logged = !!S.me;
  const isAdmin = S.me && S.me.role === 'admin';
  return `
  <button class="backlink" onclick="location.hash='#/matches'">← رجوع للمباريات</button>
  <section class="section"><div class="section-title">${esc(m.title)} <span class="medal-tag puskas">📅 قادمة</span></div>
    <p class="section-sub">${esc(m.competition || '')} • ${fmtDate(m.date)} • ${fmtTime(m.dateTime)}${t ? ' • 📍 تارتان ' + esc(t.name) : ''}</p>
    <p class="num" id="match-countdown" data-mid="${m.id}" style="font-size:22px;color:var(--volt)">${countdownText(m)}</p>
  </section>
  <section class="section"><div class="section-title" style="font-size:17px">👕 تقسيمة الفرق</div>
    ${pitchMapHTML(m)}
    ${unassigned.length ? `<div class="panel"><h3>⏳ بدون فريق بعد — ${unassigned.length}</h3>
      <p class="muted">${unassigned.map((p) => esc(p.name)).join(' • ')}</p></div>` : ''}
  </section>
  ${logged ? `<div class="panel"><h3>📍 هل تحضر المباراة؟</h3>
      <div class="row">
        <button class="chipbtn" data-att="in">✅ أحضر</button>
        <button class="chipbtn" data-att="out">❌ لا أحضر</button>
        <button class="chipbtn" data-att="maybe">🤔 ربما</button>
      </div>
      <p id="vote-msg" class="muted"></p>
    </div>` : '<div class="panel"><p class="muted">سجّل دخولك كلاعب لتأكيد حضورك.</p></div>'}
  ${isAdmin ? squadEditorHTML(m) : ''}`;
}
function matchHTML(id) {
  const m = matchById(id);
  if (!m) return '<section class="section"><p>المباراة غير موجودة</p></section>';
  if (isUpcoming(m)) return upcomingMatchHTML(m);
  const perfs = (S.data.performances || []).filter((x) => x.matchId === m.id);
  const teamPerf = (teamArr) => teamArr.map((n) => ({ name: n, perf: perfs.find((pf) => playerById(pf.playerId)?.name === n) })).filter((x) => x.perf);
  const teamA = teamPerf(m.teamA), teamB = teamPerf(m.teamB);
  const teamBlock = (label, score, arr) => `
    <div class="team-block cut"><h4>${esc(label)} <span class="sc">${score ?? '–'}</span></h4>
      ${arr.map(({ name, perf }) => {
        const p = playerById(perf.playerId);
        return `<div class="prow">
          <b class="nm">${esc(name)}</b>
          ${perf.star ? '<span class="medal-tag">⭐ نجم</span>' : ''}
          ${perf.medal ? `<span class="medal-tag">${esc(perf.medal)}</span>` : ''}
          <span class="st">⚽ ${perf.goals} • 👟 ${perf.assists}${perf.injuries ? ' • 🤕 ' + perf.injuries : ''} • تقييم <b class="num">${perf.rating ?? '–'}</b></span>
          ${perf.rating != null ? `<div class="ratebar"><i style="width:${(perf.rating / 10) * 100}%"></i></div>` : ''}
        </div>`;
      }).join('') || '<p class="muted">لا بيانات أداء</p>'}
    </div>`;
  const logged = !!S.me;
  return `
  <button class="backlink" onclick="location.hash='#/matches'">← رجوع للمباريات</button>
  <section class="section"><div class="section-title">${esc(m.title)}</div>
    <p class="section-sub">${esc(m.competition || '')} • ${fmtDate(m.date)} • ${esc(m.teamAName)} ${m.scoreA ?? '–'} – ${m.scoreB ?? '–'} ${esc(m.teamBName)}</p>
    <div class="row">
      ${medalNames(m.gold, '', '🥇 ذهبية')}
      ${medalNames(m.silver, 'silver', '🥈 فضية')}
      ${medalNames(m.bronze, 'bronze', '🥉 برونزية')}
      ${medalNames(m.puskas, 'puskas', '🏆 بوشكاش')}
    </div>
  </section>
  <div class="panel">${teamBlock(m.teamAName, m.scoreA, teamA)}${teamBlock(m.teamBName, m.scoreB, teamB)}</div>
  ${logged ? `<div class="panel"><h3>🗳️ صوّت لأفضل لاعب</h3>
      <div class="row" id="vote-row">${[...teamA, ...teamB].map(({ name, perf }) =>
        `<button class="chipbtn" data-vote="${perf.playerId}">${esc(name)}</button>`).join('')}</div>
      <div style="height:10px"></div>
      <h3>📍 هل تحضر المباراة القادمة؟</h3>
      <div class="row">
        <button class="chipbtn" data-att="in">✅ أحضر</button>
        <button class="chipbtn" data-att="out">❌ لا أحضر</button>
        <button class="chipbtn" data-att="maybe">🤔 ربما</button>
      </div>
      <p id="vote-msg" class="muted"></p>
    </div>` : '<div class="panel"><p class="muted">سجّل دخولك كلاعب للتصويت وتأكيد الحضور.</p></div>'}
  ${S.me && S.me.role === 'admin' ? `<section class="section"><button class="btn" onclick="location.hash='#/account'">✏️ تعديل هذه المباراة (أدمن)</button></section>` : ''}`;
}

/* ---------- leaderboard ---------- */
const LB_METRICS = [
  ['goals', '⚽ أهداف'], ['assists', '👟 أسيست'], ['energy', '⚡ طاقة'],
  ['rating', '⭐ تقييم'], ['played', '🏟️ مشاركات'], ['wins', '🏆 انتصارات'],
];
function lbValue(p, metric) {
  if (metric === 'rating') {
    const ps = (S.data.performances || []).filter((x) => x.playerId === p.id && x.rating != null);
    return ps.length ? ps.reduce((s, x) => s + x.rating, 0) / ps.length : null;
  }
  return p[metric];
}
function leaderboardRows(metric, limit) {
  const rows = S.data.players.map((p) => ({ p, v: lbValue(p, metric) }))
    .filter((r) => r.v != null).sort((a, b) => b.v - a.v);
  let rank = 0, prev = null;
  const shown = limit ? rows.slice(0, limit) : rows;
  return shown.map((r, i) => {
    if (r.v !== prev) { rank = i + 1; prev = r.v; }
    const val = metric === 'rating' ? r.v.toFixed(1) : r.v;
    return `<div class="lb-row ${rank === 1 ? 'lb-group' : ''}" onclick="location.hash='#/player/${r.p.id}'">
      <span class="rank">${rank}</span>
      <span class="nm">${esc(r.p.name)}</span>
      <span class="val">${val}</span>
    </div>`;
  }).join('') || '<p class="muted">لا بيانات</p>';
}
function leaderboardHTML() {
  return `<section class="section"><div class="section-title">🏆 الترتيب</div>
    <p class="section-sub">ترتيب مشترك كثيف — اللاعبون المتساوون يأخذون نفس المركز</p>
    <div class="lb-controls">${LB_METRICS.map(([k, lb]) =>
      `<button class="chipbtn ${S.lbMetric === k ? 'on' : ''}" onclick="window.__lb('${k}')">${lb}</button>`).join('')}</div>
    <div id="lb-list">${leaderboardRows(S.lbMetric)}</div>
  </section>`;
}
window.__lb = (k) => { S.lbMetric = k; render(); };

/* ---------- map ---------- */
function mapHTML() {
  const admin = S.me && S.me.role === 'admin';
  return `<section class="section"><div class="section-title">🗺️ خريطة الكوت</div>
    <p class="section-sub">نهر دجلة كما في خرائط Google — التارتانات الثلاثة فقط</p>
    <div class="map-wrap cut" id="kut-map">${kutMapSVG(admin)}</div>
    <div style="height:12px"></div>
    ${S.data.tartans.map((t) => `<div class="lb-row"><span class="nm">⚽ ${esc(t.name)}</span><span class="muted">${t.lat}, ${t.lng}</span></div>`).join('')}
  </section>`;
}

/* ---------- chat ---------- */
async function loadConvs() {
  if (!S.me) return;
  try {
    S.convs = await api('/api/chat/conversations');
    if (S.view === 'chat') {
      const el = $('#chat-list');
      if (el) el.innerHTML = chatListInner();
    }
  } catch {}
}
function chatListHTML() {
  if (!S.me) return `<section class="section"><div class="section-title">💬 الشات</div>
    <p class="muted">الشات للاعبين المسجلين فقط. سجّل دخولك بكودك من تبويب «حسابي».</p>
    <br><button class="btn" onclick="location.hash='#/account'">تسجيل الدخول</button></section>`;
  return `<section class="section"><div class="section-title">💬 الشات</div>
    <div class="row" style="margin-bottom:12px">
      <button class="btn sm cyan" onclick="window.__newDM()">＋ محادثة خاصة</button>
      <button class="btn sm cyan" onclick="window.__newGroup()">＋ كروب جديد</button>
    </div>
    <div id="chat-list">${chatListInner()}</div>
  </section>`;
}
function chatListInner() {
  if (!S.convs.length) return '<p class="muted">لا محادثات بعد</p>';
  return S.convs.map((c) => {
    const last = c.lastMessage;
    const lastText = last ? (last.kind === 'text' ? last.body : last.kind === 'voice' ? '🎤 رسالة صوتية' : last.kind === 'sticker' ? '😀 ملصق' : '🎞️ GIF') : '—';
    const icon = c.type === 'dm' ? '👤' : c.type === 'temp' ? '⚽' : c.type === 'public' ? '📣' : '👥';
    return `<button class="chat-list-item" onclick="location.hash='#/room/${c.id}'">
      <span class="av">${icon}</span>
      <span class="grow"><span class="nm">${esc(c.displayName)}</span><br><span class="last">${esc(lastText)}</span></span>
    </button>`;
  }).join('');
}
window.__newDM = async () => {
  const list = S.data.players.filter((p) => p.id !== S.me.player.id)
    .map((p) => `${p.id} — ${p.name}`).join('\n');
  const id = prompt('اختر لاعباً (اكتب رقمه):\n' + list);
  if (!id) return;
  try {
    const r = await api('/api/chat/conversations', { method: 'POST', body: JSON.stringify({ type: 'dm', playerId: Number(id) }) });
    location.hash = '#/room/' + r.id;
  } catch (e) { toast('تعذّر إنشاء المحادثة'); }
};
window.__newGroup = async () => {
  const name = prompt('اسم الكروب الجديد:');
  if (!name) return;
  const ids = prompt('أرقام اللاعبين مفصولة بفاصلة (اختياري):\n' + S.data.players.map((p) => `${p.id} — ${p.name}`).join('\n'));
  try {
    const r = await api('/api/chat/conversations', { method: 'POST', body: JSON.stringify({ type: 'group', name, memberIds: (ids || '').split(',').map((x) => Number(x.trim())).filter(Boolean) }) });
    location.hash = '#/room/' + r.id;
  } catch (e) { toast('تعذّر إنشاء الكروب'); }
};
function chatRoomHTML(id) {
  const c = S.convs.find((x) => x.id === Number(id));
  S.currentConv = Number(id);
  const name = c ? c.displayName : 'محادثة';
  return `<button class="backlink" onclick="location.hash='#/chat'">← رجوع للشات</button>
  <section class="section"><div class="section-title">💬 ${esc(name)}</div></section>
  <div class="panel" id="msg-list" style="min-height:200px;max-height:52vh;overflow-y:auto">
    <p class="muted">جارٍ تحميل الرسائل…</p>
  </div>
  <div id="picker-area"></div>
  <div class="chat-input">
    <button class="chipbtn" onclick="window.__togglePicker('stickers')" title="ملصقات">😀</button>
    <button class="chipbtn" onclick="window.__togglePicker('gifs')" title="GIF">🎞️</button>
    <button class="chipbtn" id="rec-btn" onclick="window.__toggleRecord()" title="رسالة صوتية">🎤</button>
    <input id="chat-text" placeholder="اكتب رسالة…" autocomplete="off">
    <button class="btn sm" onclick="window.__sendText()">إرسال</button>
    <button class="chipbtn" onclick="window.__startCall()" title="مكالمة صوتية">📞</button>
  </div>`;
}
async function loadMessages(cid) {
  try {
    S.messages = await api(`/api/chat/conversations/${cid}/messages`);
    renderMessages();
  } catch { const el = $('#msg-list'); if (el) el.innerHTML = '<p class="err">تعذّر تحميل الرسائل</p>'; }
}
function renderMessages() {
  const el = $('#msg-list');
  if (!el) return;
  el.innerHTML = S.messages.map((m) => {
    const mine = S.me && m.senderId === S.me.player.id;
    let body = '';
    if (m.kind === 'text') body = esc(m.body);
    else if (m.kind === 'sticker') body = `<img class="sticker" src="${esc(m.meta?.url || '')}" alt="sticker">`;
    else if (m.kind === 'gif') body = `<img class="gif" src="${esc(m.meta?.url || '')}" alt="gif">`;
    else if (m.kind === 'voice') body = `<audio controls preload="none" src="${esc(m.meta?.url || '')}" style="width:100%"></audio><span class="muted">${m.meta?.seconds || 0} ثانية</span>`;
    const time = new Date(m.createdAt).toLocaleTimeString('ar', { hour: '2-digit', minute: '2-digit' });
    return `<div class="msg ${mine ? 'mine' : ''}">${body}<div class="meta">${esc(m.senderName || '—')} • ${time}</div></div>`;
  }).join('') || '<p class="muted">لا رسائل بعد — ابدأ الحديث!</p>';
  el.scrollTop = el.scrollHeight;
  const inp = $('#chat-text');
  if (inp) inp.onkeydown = (e) => { if (e.key === 'Enter') window.__sendText(); };
}
window.__sendText = async () => {
  const inp = $('#chat-text');
  const text = (inp?.value || '').trim();
  if (!text) return;
  inp.value = '';
  try {
    await api(`/api/chat/conversations/${S.currentConv}/messages`, { method: 'POST', body: JSON.stringify({ kind: 'text', body: text }) });
  } catch { toast('تعذّر إرسال الرسالة'); }
};
window.__togglePicker = async (kind) => {
  const area = $('#picker-area');
  if (S.picker === kind) { S.picker = null; area.innerHTML = ''; return; }
  S.picker = kind;
  if (kind === 'stickers') {
    try { S.packs = await api('/api/stickers/packs'); } catch { S.packs = []; }
    area.innerHTML = `<div class="picker">
      <div class="row" style="margin-bottom:8px">
        <input id="pack-url" class="grow" placeholder="الصق رابط حزمة تيليجرام: t.me/addstickers/اسم_الحزمة" style="background:var(--bg2);border:1px solid var(--line);padding:8px">
        <button class="btn sm" onclick="window.__addPack()">ربط الحزمة</button>
      </div>
      ${S.packs.length ? S.packs.map((p) => `<div><b>${esc(p.title || p.name)}</b> <span class="muted">(${p.stickers.length} ملصق)</span>
        <div>${p.stickers.slice(0, 24).map((s) => `<span class="stk" onclick="window.__sendSticker('${s.file_id}', '${esc(s.url || '')}')"><img src="${esc(s.url || '')}" alt="sticker"></span>`).join('')}</div></div>`).join('')
        : '<p class="muted">لا حزم مربوطة بعد — الصق رابط حزمتك من تيليجرام أعلاه.</p>'}
    </div>`;
  } else {
    try { S.gifs = await api('/api/gifs'); } catch { S.gifs = []; }
    area.innerHTML = `<div class="picker">
      <div class="row" style="margin-bottom:8px">
        <input id="gif-url" class="grow" placeholder="الصق رابط GIF" style="background:var(--bg2);border:1px solid var(--line);padding:8px">
        <button class="btn sm" onclick="window.__addGif()">إضافة GIF</button>
      </div>
      ${S.gifs.length ? S.gifs.map((g) => `<span class="stk" onclick="window.__sendGif('${esc(g.url)}')"><img src="${esc(g.url)}" alt="gif"></span>`).join('') : '<p class="muted">لا GIFs محفوظة بعد.</p>'}
    </div>`;
  }
};
window.__addPack = async () => {
  const url = ($('#pack-url')?.value || '').trim();
  if (!url) return;
  try {
    const p = await api('/api/stickers/packs', { method: 'POST', body: JSON.stringify({ url }) });
    toast('تم ربط الحزمة: ' + (p.title || p.name));
    S.picker = null; window.__togglePicker('stickers');
  } catch (e) { toast('تعذّر ربط الحزمة — تأكد من الرابط ومن إعداد TELEGRAM_BOT_TOKEN'); }
};
window.__addGif = async () => {
  const url = ($('#gif-url')?.value || '').trim();
  if (!url) return;
  try { await api('/api/gifs', { method: 'POST', body: JSON.stringify({ url }) }); S.picker = null; window.__togglePicker('gifs'); }
  catch { toast('تعذّر إضافة GIF'); }
};
window.__sendSticker = async (fileId, url) => {
  try {
    await api(`/api/chat/conversations/${S.currentConv}/messages`, { method: 'POST', body: JSON.stringify({ kind: 'sticker', meta: { file_id: fileId, url } }) });
    S.picker = null; $('#picker-area').innerHTML = '';
  } catch { toast('تعذّر إرسال الملصق'); }
};
window.__sendGif = async (url) => {
  try {
    await api(`/api/chat/conversations/${S.currentConv}/messages`, { method: 'POST', body: JSON.stringify({ kind: 'gif', meta: { url } }) });
    S.picker = null; $('#picker-area').innerHTML = '';
  } catch { toast('تعذّر إرسال GIF'); }
};
window.__toggleRecord = async () => {
  const btn = $('#rec-btn');
  if (S.recording) {
    S.recording.stop();
    S.recording = null;
    if (btn) btn.textContent = '🎤';
    return;
  }
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    const rec = new MediaRecorder(stream);
    const chunks = [];
    const started = Date.now();
    rec.ondataavailable = (e) => chunks.push(e.data);
    rec.onstop = async () => {
      stream.getTracks().forEach((t) => t.stop());
      const blob = new Blob(chunks, { type: rec.mimeType || 'audio/webm' });
      const reader = new FileReader();
      reader.onloadend = async () => {
        try {
          await api(`/api/chat/conversations/${S.currentConv}/voice`, { method: 'POST', body: JSON.stringify({ audio: reader.result, seconds: Math.round((Date.now() - started) / 1000) }) });
        } catch { toast('تعذّر إرسال الرسالة الصوتية'); }
      };
      reader.readAsDataURL(blob);
    };
    rec.start();
    S.recording = rec;
    if (btn) btn.textContent = '⏹️ إيقاف';
    toast('جارٍ التسجيل… اضغط إيقاف للإرسال');
  } catch { toast('تعذّر الوصول إلى الميكروفون'); }
};

/* ---------- voice calls (WebRTC, server signals via WS) ---------- */
const Call = {
  room: null, pc: {}, local: null, remoteAudio: {},
  async start() {
    if (!S.me || !S.currentConv) return;
    this.room = 'call-' + S.currentConv;
    try {
      this.local = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch { toast('تعذّر الوصول إلى الميكروفون'); return; }
    const ov = $('#call-overlay');
    ov.innerHTML = `<div class="ring">📞</div><h2>مكالمة صوتية</h2><p class="muted">بانتظار انضمام الآخرين…</p>
      <div id="call-peers" class="muted"></div>
      <div class="row" style="justify-content:center">
        <button class="btn sm" id="call-mute">🔇 كتم</button>
        <button class="btn sm danger" onclick="Call.end()">إنهاء ❌</button>
      </div>`;
    ov.classList.remove('hidden');
    $('#call-mute').onclick = () => {
      const on = this.local.getAudioTracks().some((t) => t.enabled);
      this.local.getAudioTracks().forEach((t) => { t.enabled = !on; });
      $('#call-mute').textContent = on ? '🔊 إلغاء الكتم' : '🔇 كتم';
    };
    wsSend({ type: 'call-signal', room: this.room, action: 'join' });
  },
  end() {
    if (this.room) wsSend({ type: 'call-signal', room: this.room, action: 'leave' });
    this.local?.getTracks().forEach((t) => t.stop());
    Object.values(this.pc).forEach((pc) => pc.close());
    this.pc = {}; this.room = null; this.local = null;
    Object.values(this.remoteAudio).forEach((a) => a.remove());
    this.remoteAudio = {};
    $('#call-overlay').classList.add('hidden');
  },
  peerPC(peerId) {
    if (this.pc[peerId]) return this.pc[peerId];
    const pc = new RTCPeerConnection({ iceServers: [{ urls: 'stun:stun.l.google.com:19302' }] });
    this.local.getTracks().forEach((t) => pc.addTrack(t, this.local));
    pc.onicecandidate = (e) => { if (e.candidate) wsSend({ type: 'call-signal', room: this.room, action: 'ice', to: peerId, payload: e.candidate }); };
    pc.ontrack = (e) => {
      if (!this.remoteAudio[peerId]) {
        const a = document.createElement('audio');
        a.autoplay = true; a.playsInline = true;
        a.srcObject = e.streams[0];
        document.body.appendChild(a);
        this.remoteAudio[peerId] = a;
      }
    };
    this.pc[peerId] = pc;
    return pc;
  },
  async onSignal(m) {
    if (!this.room) {
      if (m.type === 'call-signal' && m.action === 'peer-joined') toast('📞 ' + (playerById(m.from)?.name || 'لاعب') + ' يتصل بك في كروب — افتح المحادثة واضغط 📞');
      return;
    }
    if (m.room !== this.room) return;
    if (m.type === 'call-peers') {
      for (const pid of m.peers) {
        const pc = this.peerPC(pid);
        const offer = await pc.createOffer();
        await pc.setLocalDescription(offer);
        wsSend({ type: 'call-signal', room: this.room, action: 'offer', to: pid, payload: offer });
      }
      this.updatePeers();
    } else if (m.type === 'call-signal') {
      if (m.action === 'peer-joined') {
        const pc = this.peerPC(m.from);
        const offer = await pc.createOffer();
        await pc.setLocalDescription(offer);
        wsSend({ type: 'call-signal', room: this.room, action: 'offer', to: m.from, payload: offer });
        this.updatePeers();
      } else if (m.action === 'peer-left') {
        this.pc[m.from]?.close(); delete this.pc[m.from];
        this.remoteAudio[m.from]?.remove(); delete this.remoteAudio[m.from];
        this.updatePeers();
      } else if (m.action === 'offer') {
        const pc = this.peerPC(m.from);
        await pc.setRemoteDescription(new RTCSessionDescription(m.payload));
        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        wsSend({ type: 'call-signal', room: this.room, action: 'answer', to: m.from, payload: answer });
      } else if (m.action === 'answer') {
        await this.pc[m.from]?.setRemoteDescription(new RTCSessionDescription(m.payload));
      } else if (m.action === 'ice' && m.payload) {
        try { await this.pc[m.from]?.addIceCandidate(new RTCIceCandidate(m.payload)); } catch {}
      }
    }
  },
  updatePeers() {
    const el = $('#call-peers');
    if (el) el.textContent = 'المتصلون الآن: ' + (Object.keys(this.pc).length + 1) + ' (أنت + ' + Object.keys(this.pc).length + ')';
  },
};
window.__startCall = () => Call.start();

/* ---------- account / admin ---------- */
function accountHTML() {
  if (!S.me) return `<section class="section"><div class="section-title">👤 حسابي</div>
    <p class="muted">أنت تتصفح كمشاهد. سجّل دخولك كلاعب للمشاركة بالشات وتعديل ملفك.</p>
    <br><button class="btn" onclick="window.__gotoLogin()">تسجيل الدخول كلاعب</button></section>`;
  const p = S.me.player;
  const isAdmin = S.me.role === 'admin';
  return `<section class="section"><div class="section-title">👤 ${esc(p.name)}</div>
    <p class="muted">الدور: ${isAdmin ? 'أدمن — تعديل كامل' : 'لاعب'} • الفريق: FC Strawnana</p>
    <div class="panel">${jerseyHTML(p)}<p style="text-align:center" class="muted">${esc(p.jerseyName || '')} • <span class="num">${p.jerseyNumber ?? ''}</span></p></div>
    <button class="btn ghost" id="logout-btn">تسجيل الخروج</button>
  </section>
  ${isAdmin ? adminHTML() : ''}`;
}
window.__gotoLogin = () => { S.onb = { step: 'team', team: null, playerId: null }; render(); };
function adminHTML() {
  const players = S.data.players;
  return `
  <section class="section"><div class="section-title">🛠️ لوحة الأدمن</div></section>
  <div class="panel"><h3>🔄 مزامنة Notion</h3>
    <p class="muted">آخر مزامنة: <span id="sync-at">${esc(S.data.lastSyncAt || 'لم تتم بعد')}</span></p>
    <button class="btn cyan" id="sync-btn">مزامنة الآن من Notion</button>
    <p id="sync-msg" class="muted"></p>
  </div>
  <div class="panel"><h3>✏️ تعديل لاعب</h3>
    <div class="field"><label>اللاعب</label><select id="adm-player">${players.map((p) => `<option value="${p.id}">${esc(p.name)}</option>`).join('')}</select></div>
    <div class="admin-grid">
      <div class="field"><label>الاسم على القميص (لاتيني)</label><input id="adm-jname" dir="ltr"></div>
      <div class="field"><label>رقم القميص</label><input id="adm-jnum" type="number" min="1" max="99" dir="ltr"></div>
      <div class="field"><label>أهداف</label><input id="adm-goals" type="number" dir="ltr"></div>
      <div class="field"><label>أسيست</label><input id="adm-assists" type="number" dir="ltr"></div>
      <div class="field"><label>طاقة</label><input id="adm-energy" type="number" min="0" max="99" dir="ltr"></div>
      <div class="field"><label>مركز (مثال: SS, DMF)</label><input id="adm-pos" dir="ltr"></div>
      <div class="field"><label>قدم (R / L)</label><input id="adm-foot" dir="ltr" maxlength="1"></div>
      <div class="field"><label>كود دخول جديد (اختياري)</label><input id="adm-code" dir="ltr" placeholder="XXXX-XXXX-XXXX-XXXX"></div>
    </div>
    <button class="btn" id="adm-save-player">حفظ تعديلات اللاعب</button>
    <p id="adm-player-msg" class="muted"></p>
  </div>
  <div class="panel"><h3>➕ إضافة لاعب جديد</h3>
    <div class="field"><label>الاسم</label><input id="adm-new-name"></div>
    <div class="admin-grid">
      <div class="field"><label>الاسم على القميص</label><input id="adm-new-jname" dir="ltr"></div>
      <div class="field"><label>رقم القميص</label><input id="adm-new-jnum" type="number" dir="ltr"></div>
    </div>
    <button class="btn" id="adm-add-player">إضافة اللاعب</button>
    <p id="adm-add-msg" class="muted"></p>
  </div>
  <div class="panel"><h3>⚽ جدولة / إضافة مباراة</h3>
    <div class="field"><label>العنوان (مثال: Laliga العزة 06)</label><input id="adm-m-title"></div>
    <div class="field"><label>نوع المباراة</label><select id="adm-m-kind">
      <option value="upcoming">📅 مباراة قادمة — جدولة (بدون نتيجة)</option>
      <option value="played">🏟️ مباراة لُعبت — مع نتيجة</option>
    </select></div>
    <div class="admin-grid">
      <div class="field"><label>التاريخ</label><input id="adm-m-date" type="date"></div>
      <div class="field"><label>الوقت (بتوقيت بغداد)</label><input id="adm-m-time" type="time" value="18:00" dir="ltr"></div>
      <div class="field"><label>تارتان</label><select id="adm-m-tartan"><option value="">—</option>${S.data.tartans.map((t) => `<option value="${t.id}">${esc(t.name)}</option>`).join('')}</select></div>
      <div id="adm-m-scores" style="display:contents">
        <div class="field"><label>أهداف 🍓</label><input id="adm-m-sa" type="number" dir="ltr"></div>
        <div class="field"><label>أهداف 🍌</label><input id="adm-m-sb" type="number" dir="ltr"></div>
      </div>
    </div>
    <button class="btn" id="adm-add-match">إضافة المباراة + إنشاء كروبها المؤقت</button>
    <p id="adm-match-msg" class="muted"></p>
  </div>
  <div class="panel"><h3>🗺️ إضافة تارتان</h3>
    <div class="admin-grid">
      <div class="field"><label>الاسم</label><input id="adm-t-name"></div>
      <div class="field"><label>خط العرض lat</label><input id="adm-t-lat" type="number" step="0.00001" dir="ltr"></div>
      <div class="field"><label>خط الطول lng</label><input id="adm-t-lng" type="number" step="0.00001" dir="ltr"></div>
    </div>
    <button class="btn" id="adm-add-tartan">إضافة التارتان</button>
    <p id="adm-tartan-msg" class="muted"></p>
  </div>
  <div class="panel"><h3>📋 ملخص تعديلاتي</h3>
    <div id="changes-list"><p class="muted">جارٍ التحميل…</p></div>
    <br><button class="btn ghost" id="copy-changes">📋 نسخ الملخص</button>
  </div>`;
}
function bindAccount() {
  const syncBtn = $('#sync-btn');
  if (syncBtn) syncBtn.onclick = async () => {
    const msg = $('#sync-msg');
    msg.textContent = 'جارٍ المزامنة…';
    try {
      const r = await api('/api/sync', { method: 'POST' });
      msg.textContent = `تمت المزامنة: ${r.players || 0} لاعب، ${r.matches || 0} مباراة، ${r.performances || 0} أداء`;
      await loadState(); render();
    } catch (e) { msg.textContent = 'فشلت المزامنة: ' + (e.message === 'notion_not_configured' ? 'مفتاح NOTION_API_KEY غير مضبوط على الخادم' : e.message); }
  };
  const sel = $('#adm-player');
  if (sel) {
    const fill = () => {
      const p = playerById(sel.value);
      if (!p) return;
      $('#adm-jname').value = p.jerseyName || '';
      $('#adm-jnum').value = p.jerseyNumber ?? '';
      $('#adm-goals').value = p.goals || 0;
      $('#adm-assists').value = p.assists || 0;
      $('#adm-energy').value = p.energy ?? '';
      $('#adm-pos').value = p.posCode || '';
      $('#adm-foot').value = p.foot || '';
    };
    sel.onchange = fill; fill();
    $('#adm-save-player').onclick = async () => {
      const msg = $('#adm-player-msg');
      try {
        const body = {
          jerseyName: $('#adm-jname').value.trim().toUpperCase(),
          jerseyNumber: Number($('#adm-jnum').value),
          goals: Number($('#adm-goals').value),
          assists: Number($('#adm-assists').value),
          energy: $('#adm-energy').value === '' ? null : Number($('#adm-energy').value),
          posCode: $('#adm-pos').value.trim().toUpperCase(),
          foot: $('#adm-foot').value.trim().toUpperCase(),
        };
        await api(`/api/admin/players/${sel.value}`, { method: 'PUT', body: JSON.stringify(body) });
        const code = $('#adm-code').value.trim();
        if (code) await api(`/api/admin/players/${sel.value}/code`, { method: 'POST', body: JSON.stringify({ code }) });
        msg.textContent = 'تم الحفظ ✓';
        await loadState(); render();
      } catch (e) { msg.textContent = 'خطأ: ' + e.message; }
    };
    $('#adm-add-player').onclick = async () => {
      const msg = $('#adm-add-msg');
      try {
        await api('/api/admin/players', { method: 'POST', body: JSON.stringify({ name: $('#adm-new-name').value.trim(), jerseyName: $('#adm-new-jname').value.trim().toUpperCase(), jerseyNumber: Number($('#adm-new-jnum').value) }) });
        msg.textContent = 'تمت الإضافة ✓ — امنح اللاعب كود دخول من قسم تعديل اللاعب';
        await loadState(); render();
      } catch (e) { msg.textContent = 'خطأ: ' + e.message; }
    };
    const kindSel = $('#adm-m-kind');
    if (kindSel) {
      const toggleScores = () => { $('#adm-m-scores').style.display = kindSel.value === 'upcoming' ? 'none' : 'contents'; };
      kindSel.onchange = toggleScores; toggleScores();
    }
    $('#adm-add-match').onclick = async () => {
      const msg = $('#adm-match-msg');
      try {
        const kind = $('#adm-m-kind').value;
        const body = {
          title: $('#adm-m-title').value.trim(), date: $('#adm-m-date').value,
          time: $('#adm-m-time').value || '18:00', status: kind,
          tartanId: $('#adm-m-tartan').value ? Number($('#adm-m-tartan').value) : null,
        };
        if (kind === 'played') {
          body.scoreA = $('#adm-m-sa').value === '' ? null : Number($('#adm-m-sa').value);
          body.scoreB = $('#adm-m-sb').value === '' ? null : Number($('#adm-m-sb').value);
        }
        await api('/api/admin/matches', { method: 'POST', body: JSON.stringify(body) });
        msg.textContent = kind === 'upcoming' ? 'تمت جدولة المباراة القادمة ✓' : 'تمت إضافة المباراة وإنشاء كروبها المؤقت ✓';
        await loadState(); render();
      } catch (e) { msg.textContent = 'خطأ: ' + e.message; }
    };
    $('#adm-add-tartan').onclick = async () => {
      const msg = $('#adm-tartan-msg');
      try {
        await api('/api/admin/tartans', { method: 'POST', body: JSON.stringify({ name: $('#adm-t-name').value.trim(), lat: Number($('#adm-t-lat').value), lng: Number($('#adm-t-lng').value) }) });
        msg.textContent = 'تمت إضافة التارتان ✓';
        await loadState(); render();
      } catch (e) { msg.textContent = 'خطأ: ' + e.message; }
    };
    $('#copy-changes').onclick = async () => {
      try {
        const rows = await api('/api/admin/changes');
        const text = rows.map((r) => `${new Date(r.createdAt).toLocaleString('ar')} — ${r.adminName}: ${r.summary}`).join('\n');
        await navigator.clipboard.writeText(text || 'لا تعديلات بعد');
        toast('تم نسخ الملخص ✓');
      } catch { toast('تعذّر النسخ'); }
    };
    api('/api/admin/changes').then((rows) => {
      const el = $('#changes-list');
      if (el) el.innerHTML = rows.length ? rows.slice(0, 20).map((r) => `<p style="font-size:13px">• ${esc(r.summary)} <span class="muted">— ${new Date(r.createdAt).toLocaleDateString('ar')}</span></p>`).join('') : '<p class="muted">لا تعديلات بعد</p>';
    }).catch(() => {});
  }
}
function bindMatchActions() {
  $$('[data-vote]').forEach((b) => {
    b.onclick = async () => {
      try {
        await api(`/api/matches/${S.param}/vote`, { method: 'POST', body: JSON.stringify({ playerId: Number(b.dataset.vote) }) });
        const m = $('#vote-msg'); if (m) m.textContent = 'تم تسجيل صوتك ✓';
      } catch { toast('تعذّر التصويت'); }
    };
  });
  $$('[data-att]').forEach((b) => {
    b.onclick = async () => {
      try {
        await api(`/api/matches/${S.param}/attendance`, { method: 'POST', body: JSON.stringify({ status: b.dataset.att }) });
        const m = $('#vote-msg'); if (m) m.textContent = 'تم تسجيل حضورك ✓';
      } catch { toast('تعذّر تسجيل الحضور'); }
    };
  });
  const saveSquad = $('#save-squad');
  if (saveSquad) saveSquad.onclick = async () => {
    const teamA = [], teamB = [];
    $$('[data-squad]').forEach((sel) => {
      if (sel.value === 'A') teamA.push(sel.dataset.squad);
      else if (sel.value === 'B') teamB.push(sel.dataset.squad);
    });
    const msg = $('#squad-msg');
    try {
      await api(`/api/admin/matches/${S.param}`, { method: 'PUT', body: JSON.stringify({ teamA, teamB }) });
      if (msg) msg.textContent = 'تم حفظ التقسيمة ✓';
      await loadState(); render();
    } catch (e) { if (msg) msg.textContent = 'خطأ: ' + e.message; }
  };
}

/* ---------- boot ---------- */
window.addEventListener('hashchange', render);
(async function boot() {
  try { await loadState(); } catch (e) {
    $('#app').innerHTML = '<div class="section"><p class="err">تعذّر الاتصال بالخادم. تأكد أن الخادم يعمل على http://localhost:3000</p></div>';
    return;
  }
  const t = token();
  if (t) {
    try {
      const me = await api('/api/auth/me');
      if (me.loggedIn) { S.me = me; connectWS(); }
      else localStorage.removeItem('sb-token');
    } catch {}
  }
  if (!S.me && localStorage.getItem('sb-role') === 'viewer') S.viewer = true;
  if (S.me) loadConvs();
  render();
})();
