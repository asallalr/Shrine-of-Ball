// Unpacks scripts/assets-bundle.json (base64) into public/assets/.
// Runs automatically on `npm install` (postinstall) and on `npm start`
// (prestart). Idempotent: only writes a file when its bytes differ.
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const root = path.join(__dirname, "..");
const bundle = JSON.parse(
  fs.readFileSync(path.join(__dirname, "assets-bundle.json"), "utf8")
);
let wrote = 0;
for (const [rel, b64] of Object.entries(bundle.files)) {
  const dest = path.join(root, "public", rel);
  const buf = Buffer.from(b64, "base64");
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  let existing = null;
  try {
    existing = fs.readFileSync(dest);
  } catch (_) {}
  if (
    !existing ||
    crypto.createHash("sha256").update(existing).digest("hex") !==
      crypto.createHash("sha256").update(buf).digest("hex")
  ) {
    fs.writeFileSync(dest, buf);
    wrote++;
  }
}
if (wrote) console.log(`[assets] unpacked ${wrote} file(s)`);
