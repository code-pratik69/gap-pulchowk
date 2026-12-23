const fs = require('node:fs');
const path = require('node:path');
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

// First-run content. Population is from the 2021 census.
if (!get('SELECT 1 FROM districts')) {
  insert('districts', { slug: 'gulmi', name: 'Gulmi', name_ne: 'गुल्मी', headquarters: 'Tamghas', headquarters_ne: 'तम्घास',
    area: '1,149 sq km', area_ne: '१,१४९ वर्ग कि.मि.', population: '246,494', population_ne: '२,४६,४९४',
    description: 'A hill district of Lumbini Province, known for bringing coffee farming to Nepal.',
    description_ne: 'लुम्बिनी प्रदेशको पहाडी जिल्ला। नेपालमा कफी खेती भित्र्याउने जिल्लाका रूपमा गुल्मी चिनिन्छ।' });
  insert('districts', { slug: 'arghakhanchi', name: 'Arghakhanchi', name_ne: 'अर्घाखाँची', headquarters: 'Sandhikharka', headquarters_ne: 'सन्धिखर्क',
    area: '1,193 sq km', area_ne: '१,१९३ वर्ग कि.मि.', population: '177,086', population_ne: '१,७७,०८६',
    description: 'A hill district of Lumbini Province. Pilgrims from the neighbouring districts visit the Supa Deurali temple.',
    description_ne: 'लुम्बिनी प्रदेशको पहाडी जिल्ला। छिमेकी जिल्लाबाट समेत भक्तजन सुपा देउराली मन्दिर आउँछन्।' });
  insert('districts', { slug: 'palpa', name: 'Palpa', name_ne: 'पाल्पा', headquarters: 'Tansen', headquarters_ne: 'तानसेन',
    area: '1,373 sq km', area_ne: '१,३७३ वर्ग कि.मि.', population: '245,027', population_ne: '२,४५,०२७',
    description: 'A hill district of Lumbini Province. Its headquarters, Tansen, is an old hill town and bazaar.',
    description_ne: 'लुम्बिनी प्रदेशको पहाडी जिल्ला। सदरमुकाम तानसेन पुरानो पहाडी सहर र बजार हो।' });
}

const DEFAULT_SETTINGS = {
  site_name: 'GAP Pulchowk', site_name_ne: 'GAP पुल्चोक',
  tagline: 'Home away from home', tagline_ne: 'घरदेखि टाढा, आफ्नै घर',
  about: 'The Gulmi Arghakhanchi Palpa Engineering Students’ Society brings together students from three neighbouring districts at Pulchowk Campus.',
  about_ne: 'गुल्मी अर्घाखाँची पाल्पा इन्जिनियरिङ विद्यार्थी समाजले पुल्चोक क्याम्पसमा तीन छिमेकी जिल्लाका विद्यार्थीलाई जोड्छ।',
  hero_photo: '', google_verification: 'RjvYoREZmeagbTvrqrEysGZK6lxzhWNjwc_Js_EbZCw',
  address: 'Pulchowk Campus, Institute of Engineering, Lalitpur, Nepal', address_ne: 'पुल्चोक क्याम्पस, इन्जिनियरिङ अध्ययन संस्थान, ललितपुर',
  email: 'gappulchowk@pcampus.edu.np',
  facebook: 'https://www.facebook.com/gap.pulchowk',
  instagram: 'https://www.instagram.com/gappulchowk',
};
for (const [k, v] of Object.entries(DEFAULT_SETTINGS)) {
  run('INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)', k, v);
}

// Committees and events collected from GAP Pulchowk's public Facebook posts; place photos are from Wikimedia Commons.
// Each part only fills an empty table; after that, edit everything in the admin panel.
const SEED_DIR = path.join(__dirname, '..', 'seed');
const readSeed = f => JSON.parse(fs.readFileSync(path.join(SEED_DIR, f), 'utf8'));
const copySeed = (from, name) => { fs.copyFileSync(path.join(SEED_DIR, from), path.join(UPLOAD_DIR, name)); return name; };
if (process.env.SEED !== '0') {
  if (!get('SELECT 1 FROM committees')) {
    for (const c of readSeed('committees.json')) {
      const { lastInsertRowid } = insert('committees', {
        name: `${c.number}th Executive Committee`, name_ne: `${String(c.number).replace(/\d/g, d => '०१२३४५६७८९'[d])}औँ कार्यसमिति`,
        term: c.term, term_ne: c.term_ne, photo: copySeed(c.poster, `seed-${c.poster}`),
        is_current: c.number === 15 ? 1 : 0, sort_order: c.number });
      c.members.forEach(([name, position, face], i) => insert('members', {
        committee_id: lastInsertRowid, name, position, photo: copySeed(`faces/${face}`, face), sort_order: i }));
    }
  }
  if (!get('SELECT 1 FROM posts')) {
    for (const e of readSeed('events.json')) insert('posts', { ...e, photo: copySeed(`events/${e.photo}`, `seed-${e.photo}`) });
  }
  if (!get('SELECT 1 FROM places')) {
    readSeed('places.json').forEach(({ credit = '', link = '', photo, ...p }, i) => insert('places', {
      ...p, photo_credit: credit, photo_link: link, sort_order: i + 1, photo: photo && copySeed(`places/${photo}`, `seed-place-${photo}`) }));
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

module.exports = { db, all, get, run, insert, BILINGUAL, ensureAdmin, DATA_DIR, UPLOAD_DIR };
