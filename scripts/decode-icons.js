// Netlify build step: decode the app icons (stored as base64 text in the repo,
// because binary files cannot be pushed through the text-only snapshot route)
// into real PNGs inside static/ before publish.
const fs = require('fs');
const path = require('path');
const data = JSON.parse(fs.readFileSync(path.join(__dirname, 'icons-base64.json'), 'utf-8'));
for (const [name, b64] of Object.entries(data)) {
  const out = path.join(__dirname, '..', 'static', name);
  fs.writeFileSync(out, Buffer.from(b64, 'base64'));
  console.log('decoded', name, fs.statSync(out).size, 'bytes');
}
