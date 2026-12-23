const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');
const bcrypt = require('bcryptjs');

const DATA_DIR = path.resolve(process.env.DATA_DIR || path.join(__dirname, '..', 'data'));
const UPLOAD_DIR = path.join(DATA_DIR, 'uploads');
fs.mkdirSync(UPLOAD_DIR, { recursive: true });

const db = new DatabaseSync(path.join(DATA_DIR, 'gap.db'));
db.exec(`
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS admins (
  id INTEGER PRIMARY KEY, username TEXT NOT NULL UNIQUE, password_hash TEXT NOT NULL,
  session_version INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL DEFAULT '');
CREATE TABLE IF NOT EXISTS districts (
  id INTEGER PRIMARY KEY, slug TEXT NOT NULL UNIQUE, name TEXT NOT NULL,
  headquarters TEXT DEFAULT '', area TEXT DEFAULT '', population TEXT DEFAULT '',
  description TEXT DEFAULT '', photo TEXT DEFAULT '');
CREATE TABLE IF NOT EXISTS committees (
  id INTEGER PRIMARY KEY, name TEXT NOT NULL, term TEXT DEFAULT '', description TEXT DEFAULT '',
  photo TEXT DEFAULT '', is_current INTEGER NOT NULL DEFAULT 0, sort_order INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS members (
  id INTEGER PRIMARY KEY, committee_id INTEGER NOT NULL REFERENCES committees(id) ON DELETE CASCADE,
  name TEXT NOT NULL, position TEXT DEFAULT '', district TEXT DEFAULT '', batch TEXT DEFAULT '',
  faculty TEXT DEFAULT '', phone TEXT DEFAULT '', email TEXT DEFAULT '',
  show_contact INTEGER NOT NULL DEFAULT 0, photo TEXT DEFAULT '', sort_order INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS alumni (
  id INTEGER PRIMARY KEY, name TEXT NOT NULL, batch TEXT DEFAULT '', faculty TEXT DEFAULT '',
  district TEXT DEFAULT '', work TEXT DEFAULT '', city TEXT DEFAULT '', link TEXT DEFAULT '',
  message TEXT DEFAULT '', photo TEXT DEFAULT '');
CREATE TABLE IF NOT EXISTS places (
  id INTEGER PRIMARY KEY, name TEXT NOT NULL, district TEXT DEFAULT '',
  description TEXT DEFAULT '', photo TEXT DEFAULT '', sort_order INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS gallery (
  id INTEGER PRIMARY KEY, photo TEXT NOT NULL DEFAULT '', caption TEXT DEFAULT '',
  album TEXT DEFAULT '', district TEXT DEFAULT '', taken_on TEXT DEFAULT '');
CREATE TABLE IF NOT EXISTS posts (
  id INTEGER PRIMARY KEY, title TEXT NOT NULL, event_date TEXT DEFAULT '', body TEXT DEFAULT '',
  link TEXT DEFAULT '', photo TEXT DEFAULT '');
CREATE TABLE IF NOT EXISTS contacts (
  id INTEGER PRIMARY KEY, name TEXT NOT NULL, role TEXT DEFAULT '', phone TEXT DEFAULT '',
  email TEXT DEFAULT '', sort_order INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS categories (
  id INTEGER PRIMARY KEY, name TEXT NOT NULL, description TEXT DEFAULT '',
  sort_order INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS entries (
  id INTEGER PRIMARY KEY, category_id INTEGER NOT NULL REFERENCES categories(id) ON DELETE CASCADE,
  title TEXT NOT NULL, subtitle TEXT DEFAULT '', description TEXT DEFAULT '', link TEXT DEFAULT '',
  photo TEXT DEFAULT '', sort_order INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS undo (page TEXT NOT NULL, data TEXT NOT NULL, at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS messages (
  id INTEGER PRIMARY KEY, name TEXT NOT NULL, contact TEXT DEFAULT '', body TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')));
`);

if (!db.prepare('PRAGMA table_info(posts)').all().some(c => c.name === 'hidden')) {
  db.exec('ALTER TABLE posts ADD COLUMN hidden INTEGER NOT NULL DEFAULT 0');
}
for (const c of ['article', 'photo_caption', 'photo_credit', 'photo_link']) {
  if (!db.prepare('PRAGMA table_info(places)').all().some(x => x.name === c)) db.exec(`ALTER TABLE places ADD COLUMN ${c} TEXT DEFAULT ''`);
}

if (!db.prepare('PRAGMA table_info(districts)').all().some(c => c.name === 'facts')) db.exec("ALTER TABLE districts ADD COLUMN facts TEXT DEFAULT ''");
for (const t of ['posts', 'places']) {
  if (!db.prepare(`PRAGMA table_info(${t})`).all().some(c => c.name === 'slug')) db.exec(`ALTER TABLE ${t} ADD COLUMN slug TEXT DEFAULT ''`);
}

// Text columns that also have a Nepali version, stored in "<column>_ne".
const BILINGUAL = {
  districts: ['name', 'headquarters', 'area', 'population', 'description'],
  committees: ['name', 'term', 'description'],
  members: ['name', 'position'],
  alumni: ['name', 'work', 'city', 'message'],
  places: ['name', 'description', 'article', 'photo_caption'],
  gallery: ['caption', 'album'],
  posts: ['title', 'body'],
  contacts: ['name', 'role'],
  categories: ['name', 'description'],
  entries: ['title', 'subtitle', 'description'],
};
for (const [table, columns] of Object.entries(BILINGUAL)) {
  const existing = db.prepare(`PRAGMA table_info(${table})`).all().map(c => c.name);
  for (const c of columns) {
    if (!existing.includes(`${c}_ne`)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${c}_ne TEXT DEFAULT ''`);
  }
}

const all = (sql, ...args) => db.prepare(sql).all(...args);
const get = (sql, ...args) => db.prepare(sql).get(...args);
const run = (sql, ...args) => db.prepare(sql).run(...args);
// Table and column names always come from this codebase, never from a request.
function insert(table, values) {
  const cols = Object.keys(values);
  return run(`INSERT INTO ${table} (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})`, ...Object.values(values));
}

// Content files, edited by hand or in Pages CMS (.pages.yml). They only fill empty tables;
// on the server, everything is then edited in the admin panel.
const CONTENT = path.join(__dirname, '..', 'content');
const read = f => JSON.parse(fs.readFileSync(path.join(CONTENT, f), 'utf8'));
const folder = dir => (fs.existsSync(path.join(CONTENT, dir)) ? fs.readdirSync(path.join(CONTENT, dir)) : [])
  .filter(f => f.endsWith('.json')).sort().flatMap(f => {
    try { return [{ ...read(`${dir}/${f}`), slug: f.slice(0, -5) }]; } catch (e) { console.error(`Skipped content/${dir}/${f}: ${e.message}`); return []; }
  });
// "/photos/places/resunga.jpg" -> a copy in the uploads folder
function photo(value) {
  if (!value) return '';
  const from = path.resolve(CONTENT, `.${path.posix.normalize(`/${value}`)}`);
  if (!from.startsWith(path.join(CONTENT, 'photos') + path.sep) || !fs.existsSync(from)) { console.error(`Photo not found: ${value}`); return ''; }
  const { name, ext } = path.parse(from);
  const file = `${name.replace(/[^\w-]+/g, '-').slice(0, 40)}-${createHash('sha1').update(value).digest('hex').slice(0, 8)}${ext.toLowerCase()}`;
  fs.copyFileSync(from, path.join(UPLOAD_DIR, file));
  return file;
}
// Only web links are allowed: a "javascript:" link would run code in the visitor's browser.
const safeUrl = v => { const s = String(v ?? '').trim(); return !s || /^https?:\/\//i.test(s) ? s : /^[a-z][a-z0-9+.-]*:(?!\d)/i.test(s) ? '' : `https://${s}`; };
const LINKS = ['link', 'photo_link', 'facebook', 'instagram'];
// Keeps only real columns, so a missing or extra field in a file never stops the site.
function add(table, values, required) {
  if (required && !String(values[required] ?? '').trim()) { console.error(`Skipped an entry without ${required} in ${table}`); return null; }
  const columns = db.prepare(`PRAGMA table_info(${table})`).all().map(c => c.name);
  const row = {};
  for (const c of columns) {
    const v = values[c];
    if (v === undefined || v === null) continue;
    row[c] = c === 'photo' ? photo(v) : LINKS.includes(c) ? safeUrl(v) : typeof v === 'boolean' ? Number(v) : typeof v === 'object' ? JSON.stringify(v) : v;
  }
  return insert(table, row).lastInsertRowid;
}
const ordinal = n => `${n}${[11, 12, 13].includes(n % 100) ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] || 'th'}`;

if (!get('SELECT 1 FROM districts')) for (const d of read('districts.json')) add('districts', d, 'slug');
for (const [k, v] of Object.entries(read('settings.json'))) {
  run('INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)', k, k === 'hero_photo' ? photo(v) : LINKS.includes(k) ? safeUrl(v) : String(v ?? ''));
}
if (process.env.SEED !== '0') {
  if (!get('SELECT 1 FROM committees')) {
    const list = folder('committees').filter(c => Number.isInteger(Number(c.number)) && Number(c.number) > 0).sort((a, b) => a.number - b.number);
    list.forEach((c, i) => {
      const n = Number(c.number);
      const id = add('committees', { ...c, name: `${ordinal(n)} Executive Committee`, name_ne: `${String(n).replace(/\d/g, d => '०१२३४५६७८९'[d])}औँ कार्यसमिति`,
        is_current: i === list.length - 1, sort_order: n });
      (c.members || []).forEach((m, k) => add('members', { ...m, committee_id: id, sort_order: k }, 'name'));
    });
  }
  if (!get('SELECT 1 FROM posts')) folder('events').forEach(e => add('posts', e, 'title'));
  if (!get('SELECT 1 FROM places')) folder('places').forEach(p => add('places', p, 'name'));
  if (!get('SELECT 1 FROM alumni')) folder('alumni').forEach(a => add('alumni', a, 'name'));
  if (!get('SELECT 1 FROM contacts')) read('contacts.json').forEach((c, i) => add('contacts', { ...c, sort_order: i }, 'name'));
  if (!get('SELECT 1 FROM gallery')) {
    folder('gallery').forEach(g => [].concat(g.photos || []).forEach(p => add('gallery', { ...g, photo: p }, 'photo')));
  }
  if (!get('SELECT 1 FROM categories')) {
    folder('categories').forEach(c => {
      const id = add('categories', c, 'name');
      if (id) (c.items || []).forEach((x, i) => add('entries', { ...x, category_id: id, sort_order: i }, 'title'));
    });
  }
}

function ensureAdmin() {
  if (get('SELECT 1 FROM admins')) return;
  const username = process.env.ADMIN_USER || 'admin';
  let password = process.env.ADMIN_PASSWORD;
  const generated = !password;
  if (generated) password = require('node:crypto').randomBytes(9).toString('base64url');
  run('INSERT INTO admins (username, password_hash) VALUES (?, ?)', username, bcrypt.hashSync(password, 12));
  console.log(generated
    ? `\nFirst run. Admin user "${username}", temporary password: ${password}\nChange it after logging in.\n`
    : `Admin user "${username}" created.`);
}

module.exports = { db, all, get, run, insert, BILINGUAL, ensureAdmin, safeUrl, DATA_DIR, UPLOAD_DIR };
