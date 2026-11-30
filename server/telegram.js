'use strict';
/* Telegram Bot API — fetch a user's own sticker pack by its t.me/addstickers/<name> link.
   Needs TELEGRAM_BOT_TOKEN. Without it the feature reports "not_configured". */
const https = require('https');
const { db } = require('./db');

function botToken() {
  return (process.env.TELEGRAM_BOT_TOKEN || '').trim();
}

function apiGet(path) {
  const token = botToken();
  return new Promise((resolve, reject) => {
    const req = https.get(`https://api.telegram.org/bot${token}${path}`, (res) => {
      let body = '';
      res.on('data', (c) => { body += c; });
      res.on('end', () => {
        try { resolve(JSON.parse(body)); } catch (e) { reject(new Error('bad telegram response')); }
      });
    });
    req.on('error', reject);
    req.setTimeout(20000, () => req.destroy(new Error('telegram timeout')));
  });
}

function packNameFromUrl(url) {
  const m = String(url || '').match(/addstickers\/([A-Za-z0-9_]+)/i)
    || String(url || '').match(/^\s*([A-Za-z0-9_]+)\s*$/);
  return m ? m[1] : null;
}

async function fetchPack(packName) {
  const data = await apiGet(`/getStickerSet?name=${encodeURIComponent(packName)}`);
  if (!data.ok) throw new Error(data.description || 'sticker set not found');
  const set = data.result;
  const stickers = [];
  for (const st of (set.stickers || []).slice(0, 120)) {
    let filePath = null;
    try {
      const f = await apiGet(`/getFile?file_id=${encodeURIComponent(st.file_id)}`);
      if (f.ok) filePath = f.result.file_path;
    } catch (e) { /* keep sticker without a resolved path */ }
    stickers.push({ file_id: st.file_id, emoji: st.emoji || '', file_path: filePath, is_animated: !!st.is_animated, is_video: !!st.is_video });
  }
  return { name: set.name, title: set.title, stickers };
}

function stickerFileUrl(filePath) {
  return `https://api.telegram.org/file/bot${botToken()}/${filePath}`;
}

function listPacks(ownerId) {
  return db.prepare('SELECT id, packName, title, stickers, createdAt FROM sticker_packs WHERE ownerId = ? ORDER BY createdAt DESC')
    .all(ownerId).map((r) => ({ ...r, stickers: JSON.parse(r.stickers) }));
}

async function addPack(ownerId, url) {
  if (!botToken()) {
    const e = new Error('telegram_not_configured');
    e.code = 'telegram_not_configured';
    throw e;
  }
  const name = packNameFromUrl(url);
  if (!name) {
    const e = new Error('bad_pack_url');
    e.code = 'bad_pack_url';
    throw e;
  }
  const pack = await fetchPack(name);
  const row = db.prepare('SELECT id FROM sticker_packs WHERE ownerId = ? AND packName = ?').get(ownerId, pack.name);
  if (row) {
    db.prepare('UPDATE sticker_packs SET title = ?, stickers = ? WHERE id = ?')
      .run(pack.title, JSON.stringify(pack.stickers), row.id);
    return { id: row.id, ...pack };
  }
  const info = db.prepare('INSERT INTO sticker_packs (ownerId, packName, title, stickers, createdAt) VALUES (?, ?, ?, ?, ?)')
    .run(ownerId, pack.name, pack.title, JSON.stringify(pack.stickers), Date.now());
  return { id: Number(info.lastInsertRowid), ...pack };
}

module.exports = { botToken, packNameFromUrl, fetchPack, stickerFileUrl, listPacks, addPack };
