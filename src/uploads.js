const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const multer = require('multer');
const sharp = require('sharp');
const { get, UPLOAD_DIR } = require('./db');

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024, files: 20, fields: 40 },
});

// Re-encoding validates that the file really is an image and drops EXIF (including GPS).
async function savePhoto(file) {
  const name = `${crypto.randomUUID()}.webp`;
  try {
    const { format } = await sharp(file.buffer).metadata();
    if (!['jpeg', 'png', 'webp'].includes(format)) throw new TypeError();
    await sharp(file.buffer, { limitInputPixels: 50_000_000 })
      .rotate()
      .resize({ width: 1600, height: 1600, fit: 'inside', withoutEnlargement: true })
      .webp({ quality: 82 })
      .toFile(path.join(UPLOAD_DIR, name));
  } catch {
    const err = new Error('That file is not a readable photo. Use JPG, PNG or WEBP.');
    err.status = 400;
    throw err;
  }
  return name;
}

const PHOTO_COLUMNS = [['districts', 'photo'], ['committees', 'photo'], ['members', 'photo'], ['alumni', 'photo'],
  ['places', 'photo'], ['gallery', 'photo'], ['posts', 'photo'], ['entries', 'photo']];

// Delete a file only when no row refers to it any more.
function removeIfUnused(name) {
  if (!name) return;
  if (PHOTO_COLUMNS.some(([t, c]) => get(`SELECT 1 FROM ${t} WHERE ${c} = ?`, name))) return;
  if (get(`SELECT 1 FROM settings WHERE value = ?`, name)) return;
  if (get('SELECT 1 FROM undo WHERE instr(data, ?) > 0', JSON.stringify(name))) return;
  fs.rmSync(path.join(UPLOAD_DIR, path.basename(name)), { force: true });
}

module.exports = { upload, savePhoto, removeIfUnused };
