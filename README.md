# Shrine of Ball — Standalone App

A complete, self-contained full-stack app for **FC Strawnana** (Shrine of Ball — معبد الكرة), Kut, Iraq. Season 2026–2027. No Replit, no Lovable, no Muse artifact, no third-party builder.

## Run it

```bash
npm install
npm start
```

Then open **http://localhost:3000** (works on any computer with Node.js ≥ 22.13).

- Data lives in SQLite at `data/shrine.db` (created automatically and seeded from `server/seed.json` on first run: **26 players, 68 performances, 6 matches, 3 tartans**).
- No build step. The client is static HTML/CSS/JS served by the server.

## What is inside

| Area | Details |
|---|---|
| Onboarding | Viewer goes straight in (view-only). Player picks team **FC Strawnana**, picks his card from the 26, enters his 16-char code (with or without dashes). Login saved (localStorage + server session). |
| Admin | **عمار صلال**'s code unlocks full editing: players (stats, jersey name/number, position, foot, energy, login codes), matches, performances, tartans, plus a Notion sync button and a copyable changes summary. |
| Home / players / matches / leaderboard | FC27 theme (navy-black, volt lime, icy cyan, slanted titles, Barlow Condensed numbers). FUT cards, real cut-out jersey with live glyph name/number, awards gallery with the real PNGs, skill bars in 5 groups, per-match rating bars, dense shared leaderboard ranks (one metric at a time). |
| Kut map | Hand-drawn SVG: the Tigris exactly on its Google course (main channel + southern channel), street grids and labels, **only the 3 tartan pins** (العزة، الهورة، ليفربول). Admins can add tartans by lat/lng. |
| Chat | Private 1-1, public group «كروب جماعتنا», create groups, temporary groups auto-created per match. Messages stored on the server, live via WebSocket. |
| Stickers & GIFs | Paste a Telegram pack link (`t.me/addstickers/<name>`) — the server fetches the pack via Bot API `getStickerSet`. GIFs from pasted links. |
| Voice messages | Record in-app (MediaRecorder), send, play back. Files in `data/voice/`. |
| Voice calls | 1-1 and group calls, WebRTC with this server as the signalling channel (WebSocket). |
| Votes & attendance | Vote for best player in a match; confirm attendance for the next match. |
| Scheduling & squads | Admin (عمار) schedules future matches — title, date + time (Baghdad time), tartan — stored with status `upcoming` and no score. The nearest one shows as «المباراة القادمة» on Home with a live countdown (days / hours / minutes), and the matches list separates upcoming from played. For an upcoming match the admin assigns players to 🍓 الفراولة / 🍌 الموز (or leaves them unassigned) from the match page; the two squads show side by side with each player's jersey name/number, unassigned players are listed, and every player sees a 👈 «أنت» badge on his own row. Attendance confirmation works for upcoming matches too. Matches get a final score → they flip to `played` automatically. Admin can also delete a match (removes its performances, votes, attendance and temp group). |

## Environment variables (optional, in `.env`)

| Variable | Purpose |
|---|---|
| `PORT` | Server port (default `3000`) |
| `NOTION_API_KEY` | Enables live sync from the Notion players/matches databases (button in the admin panel; also auto-syncs daily). Without it the app runs on the seeded data. |
| `TELEGRAM_BOT_TOKEN` | Enables fetching Telegram sticker packs. Without it, pack linking reports `telegram_not_configured`. |
| `NOTION_PLAYERS_DB`, `NOTION_MATCHES_DB` | Override the Notion database IDs (defaults are the live ones). |

See `.env.example`.

## Security

- The 26 login codes are stored **only as salted SHA-256 hashes** (`codeHash` + per-player salt). No plaintext code exists anywhere in this project.
- Sessions are random 32-byte tokens, checked with `timingSafeEqual` on code verification.
- Admin routes require the admin session; viewers and players get 403.

## Project layout

```
package.json            express + ws only
server/
  index.js              Express + WebSocket server, all REST routes, call signalling
  db.js                 SQLite schema + seed (node:sqlite, zero native build)
  auth.js               salted SHA-256 code login, sessions, admin check
  notion.js             Notion sync (players + matches, per replica-spec §6.4)
  telegram.js           Telegram Bot API getStickerSet + sticker file proxy
  seed.json             26 players / 68 performances / 6 matches / 3 tartans
public/
  index.html            SPA shell (RTL, PWA manifest, icons)
  app.js                the whole client (onboarding, views, chat, calls, admin)
  style.css             FC27 theme
  manifest.webmanifest  PWA (installable)
  assets/
    jersey-blank.png    real photo cut-out, blank name/number
    glyphs/             A–Z + 0–9, white, cut literally from the font specimen
    glyphs-gold/        A–Z + 0–9, gold, same source
    awards/             gold/silver/bronze-medal.png, puskas.png (as agreed)
    app-icon-*.png      SHRINE 11 icon (180/192/512) + app-icon-1024.jpg
data/                   created at runtime: shrine.db, voice/, stickers/
scripts/
  e2e-test.js           end-to-end test (login, chat, WS live push, admin, votes)
```

## Tests

```bash
npm start            # in one terminal
node scripts/e2e-test.js   # in another — 12 checks, must print ALL TESTS PASSED
```

The test logs in as Ammar (admin) and as a second player, creates a DM, sends messages, verifies the WebSocket live push, checks the non-admin 403, admin edit + revert, vote + attendance, the sticker-pack `telegram_not_configured` path (no token set), unauthenticated 401, and the admin changes log — then cleans up after itself.

## Assets

The image assets (jersey, awards, glyphs, icons) ship as base64 inside `scripts/assets-bundle.json` and are unpacked into `public/assets/` automatically on `npm install` and `npm start` (`scripts/unpack-assets.js`). This keeps the repository text-only so it can be pushed to GitHub with the text-only snapshot push, while a fresh clone still runs with zero manual steps.
