const crypto = require('node:crypto');
const express = require('express');
const bcrypt = require('bcryptjs');
const { db, all, get, run, insert, safeUrl } = require('./db');
const { resources, districts, settings } = require('./resources');
const { upload, savePhoto, removeIfUnused } = require('./uploads');
const i18n = require('./i18n');
const facebook = require('./facebook');
const undo = require('./undo');

const router = express.Router();
const NO_USER = bcrypt.hashSync(crypto.randomBytes(16).toString('hex'), 12); // makes a wrong username as slow as a wrong password
const attempts = new Map(); // ip -> { count, until }
const WINDOW = 15 * 60 * 1000;
const fail = message => Object.assign(new Error(message), { status: 400 });

function checkCsrf(req, res, next) {
  const sent = Buffer.from(String(req.body?._csrf || ''));
  const real = Buffer.from(String(req.session.csrf || ''));
  if (real.length && sent.length === real.length && crypto.timingSafeEqual(sent, real)) return next();
  next(Object.assign(new Error('The session expired. Refresh the page and try again.'), { status: 403 }));
}

router.use((req, res, next) => {
  if (['en', 'ne'].includes(req.query.lang)) req.session.lang = req.query.lang;
  i18n.apply(res, req.session.lang || 'en');
  req.session.csrf ||= crypto.randomBytes(24).toString('hex');
  Object.assign(res.locals, { csrf: req.session.csrf, resources, path: req.path, user: null });
  res.set('Cache-Control', 'no-store');
  next();
});

router.get('/login', (req, res) => res.render('admin/login', { error: '' }));

router.post('/login', express.urlencoded({ extended: false }), checkCsrf, (req, res) => {
  const now = Date.now();
  if (attempts.size > 5000) for (const [ip, x] of attempts) if (x.until < now) attempts.delete(ip);
  let a = attempts.get(req.ip);
  if (!a || a.until < now) a = { count: 0, until: now + WINDOW };
  if (a.count >= 8) return res.status(429).render('admin/login', { error: 'Too many wrong attempts. Try again in 15 minutes.' });
  const user = get('SELECT * FROM admins WHERE username = ?', String(req.body.username || ''));
  const match = bcrypt.compareSync(String(req.body.password || ''), user ? user.password_hash : NO_USER);
  if (!user || !match) {
    a.count++;
    attempts.set(req.ip, a);
    return res.status(401).render('admin/login', { error: 'Wrong username or password.' });
  }
  attempts.delete(req.ip);
  Object.assign(req.session, {
    uid: user.id, at: now,
    stamp: user.password_hash.slice(-12), // a password change signs out old sessions
    ver: user.session_version, // logout signs out copied cookies too
    csrf: crypto.randomBytes(24).toString('hex'),
  });
  res.redirect('/admin');
});

router.use((req, res, next) => {
  const user = req.session.uid && get('SELECT * FROM admins WHERE id = ?', req.session.uid);
  const expired = !(Date.now() - req.session.at < 8 * 3600_000);
  if (!user || expired || user.session_version !== req.session.ver || user.password_hash.slice(-12) !== req.session.stamp) return res.redirect('/admin/login');
  res.locals.user = user;
  res.locals.saved = req.query.saved === '1';
  next();
});

// All authenticated writes: parse the body, then verify the token.
router.use((req, res, next) => {
  if (req.method !== 'POST') return next();
  const parser = req.is('multipart/form-data') ? upload.any() : express.urlencoded({ extended: false });
  parser(req, res, err => (err ? next(Object.assign(err, { status: 400 })) : checkCsrf(req, res, next)));
});

router.post('/logout', (req, res) => {
  run('UPDATE admins SET session_version = session_version + 1 WHERE id = ?', res.locals.user.id);
  req.session = null;
  res.redirect('/');
});

router.get('/', (req, res) => res.render('admin/dashboard', {
  counts: Object.keys(resources).map(k => [k, get(`SELECT COUNT(*) n FROM ${k}`).n]),
  messages: get('SELECT COUNT(*) n FROM messages').n,
}));

const clean = v => (typeof v === 'string' ? v : '').replace(/\r\n/g, '\n').trim().slice(0, 5000);
const fileFor = (req, name) => (req.files || []).filter(x => x.fieldname === name);

router.get('/settings', (req, res) => {
  const row = Object.fromEntries(all('SELECT * FROM settings').map(s => [s.key, s.value]));
  res.render('admin/form', { canUndo: undo.pending('settings'), heading: 'Site settings', action: '/admin/settings', fields: settings, row, addMore: false, multi: false, back: '/admin' });
});

router.post('/settings', async (req, res) => {
  const changes = [];
  for (const field of settings) {
    const old = get('SELECT value FROM settings WHERE key = ?', field.name)?.value || '';
    let value = old;
    if (field.type === 'photo') {
      const [file] = fileFor(req, field.name);
      if (file) value = await savePhoto(file); // the only photo setting, and listed last
      else if (req.body[`remove_${field.name}`]) value = '';
    } else {
      value = clean(req.body[field.name]);
      if (field.type === 'url') value = safeUrl(value);
      if (field.name === 'google_verification') value = value.match(/content=["']([^"']+)/)?.[1] || value;
    }
    changes.push({ field, old, value });
  }
  db.exec('BEGIN');
  try {
    for (const c of changes) run('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', c.field.name, c.value);
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }
  undo.remember('settings', changes.map(c => ['settings', { key: c.field.name, value: c.old }]));
  for (const c of changes) if (c.field.type === 'photo' && c.old !== c.value) removeIfUnused(c.old);
  res.redirect('/admin/settings?saved=1');
});

// Take back the last change
router.post('/undo', (req, res) => {
  const page = undo.restore();
  res.redirect(page ? `/admin/${page}?saved=1` : '/admin');
});

// Contact form messages
router.get('/messages', (req, res) => res.render('admin/messages', { rows: all('SELECT * FROM messages ORDER BY id DESC') }));
router.post('/messages/:id/delete', (req, res) => {
  run('DELETE FROM messages WHERE id = ?', req.params.id);
  res.redirect('/admin/messages');
});

// Facebook sync
router.get('/facebook', (req, res) => res.render('admin/facebook', { st: facebook.status() }));
router.post('/facebook', async (req, res) => {
  if (facebook.status().facebook) await facebook.sync();
  res.redirect('/admin/facebook');
});

// Admin accounts
const accountPage = (res, error = '') => res.status(error ? 400 : 200).render('admin/account', { admins: all('SELECT id, username FROM admins'), error });
router.get('/account', (req, res) => accountPage(res));
router.post('/account/password', (req, res) => {
  const { current = '', next = '' } = req.body;
  if (!bcrypt.compareSync(String(current), res.locals.user.password_hash)) return accountPage(res, 'The current password is wrong.');
  if (String(next).length < 10) return accountPage(res, 'The new password needs at least 10 characters.');
  const hash = bcrypt.hashSync(String(next), 12);
  run('UPDATE admins SET password_hash = ? WHERE id = ?', hash, res.locals.user.id);
  req.session.stamp = hash.slice(-12);
  res.redirect('/admin/account?saved=1');
});
router.post('/account/add', (req, res) => {
  const username = clean(req.body.username);
  const password = String(req.body.password || '');
  if (!username || password.length < 10) return accountPage(res, 'Enter a username and a password of at least 10 characters.');
  if (get('SELECT 1 FROM admins WHERE username = ?', username)) return accountPage(res, 'That username is taken.');
  run('INSERT INTO admins (username, password_hash) VALUES (?, ?)', username, bcrypt.hashSync(password, 12));
  res.redirect('/admin/account?saved=1');
});
router.post('/account/:id/delete', (req, res) => {
  if (Number(req.params.id) === res.locals.user.id) return accountPage(res, 'You cannot delete your own account.');
  run('DELETE FROM admins WHERE id = ?', req.params.id);
  res.redirect('/admin/account?saved=1');
});

// Generic create / edit / delete
function lookup(req, res, next) {
  const key = req.params.key;
  const found = key === 'districts' ? districts : Object.hasOwn(resources, key) && resources[key];
  if (!found) return next(Object.assign(new Error('Not found.'), { status: 404 }));
  req.resource = found;
  req.key = key;
  next();
}
const withOptions = fields => fields.map(x => (x.options ? { ...x, choices: x.options() } : x));

router.get('/:key', lookup, (req, res) => {
  const r = req.resource;
  const rows = all(`SELECT * FROM ${req.key} ORDER BY ${r.orderBy}`);
  const parent = r.fields.find(x => x.sticky);
  const names = parent ? Object.fromEntries(parent.options()) : {};
  for (const row of rows) {
    row._title = row.name || row.title || row.caption || `#${row.id}`;
    row._sub = parent ? [names[row[parent.name]], row.position].filter(Boolean).join(', ') : (row.hidden ? res.locals.t('Hidden') : row.term || row.batch || row.role || row.event_date || '');
  }
  res.render('admin/list', { canUndo: undo.pending(req.key), heading: r.label, key: req.key, rows, canAdd: !r.fixed });
});

router.get('/:key/new', lookup, (req, res) => {
  const r = req.resource;
  if (r.fixed) return res.redirect(`/admin/${req.key}`);
  if (r.needs && !get(`SELECT 1 FROM ${r.needs}`)) return res.redirect(`/admin/${r.needs}/new`);
  const row = {};
  for (const x of r.fields) if (x.sticky && req.query[x.name]) row[x.name] = req.query[x.name];
  res.render('admin/form', { heading: r.label, action: `/admin/${req.key}`, fields: withOptions(r.fields), row, addMore: true, multi: !!r.multiPhoto, back: `/admin/${req.key}` });
});

router.get('/:key/:id', lookup, (req, res, next) => {
  const row = get(`SELECT * FROM ${req.key} WHERE id = ?`, req.params.id);
  if (!row) return next(Object.assign(new Error('Not found.'), { status: 404 }));
  res.render('admin/form', { heading: req.resource.label, action: `/admin/${req.key}/${row.id}`, fields: withOptions(req.resource.fields), row, addMore: false, multi: false, back: `/admin/${req.key}` });
});

function readValues(req, fields) {
  const values = {};
  for (const x of fields) {
    if (x.type === 'photo') continue;
    let v;
    if (x.type === 'checkbox') v = req.body[x.name] ? 1 : 0;
    else if (x.type === 'number') v = Math.trunc(Number(req.body[x.name]) || 0);
    else v = clean(req.body[x.name]);
    if (x.type === 'url') v = safeUrl(v);
    if (x.required && v === '') throw fail('Fill in every field marked *.');
    if (x.options && v !== '' && !x.options().some(([val]) => val === v)) throw fail('Pick a valid option.');
    values[x.name] = v;
  }
  return values;
}

router.post('/:key', lookup, async (req, res) => {
  const r = req.resource;
  if (r.fixed) throw Object.assign(new Error('Not allowed.'), { status: 405 });
  const values = readValues(req, r.fields);
  const photoField = r.fields.find(x => x.type === 'photo');
  const files = photoField ? fileFor(req, photoField.name) : [];
  if (photoField?.required && !files.length) throw fail('Choose a photo.');
  const names = [];
  try {
    for (const file of r.multiPhoto ? files : files.slice(0, 1)) names.push(await savePhoto(file));
    db.exec('BEGIN');
    try {
      if (r.multiPhoto) names.forEach(n => insert(req.key, { ...values, photo: n }));
      else insert(req.key, photoField ? { ...values, photo: names[0] || '' } : values);
      db.exec('COMMIT');
    } catch (e) { db.exec('ROLLBACK'); throw e; }
  } catch (e) {
    names.forEach(removeIfUnused);
    throw e;
  }
  undo.clear();
  if (req.body.add_more) {
    const sticky = r.fields.filter(x => x.sticky).map(x => `&${x.name}=${encodeURIComponent(values[x.name])}`);
    return res.redirect(`/admin/${req.key}/new?saved=1${sticky.join('')}`);
  }
  res.redirect(`/admin/${req.key}?saved=1`);
});

router.post('/:key/:id', lookup, async (req, res) => {
  const old = get(`SELECT * FROM ${req.key} WHERE id = ?`, req.params.id);
  if (!old) throw Object.assign(new Error('Not found.'), { status: 404 });
  const values = readValues(req, req.resource.fields);
  const photoField = req.resource.fields.find(x => x.type === 'photo');
  if (photoField) {
    const [file] = fileFor(req, photoField.name);
    if (file) values.photo = await savePhoto(file);
    else if (req.body.remove_photo && !photoField.required) values.photo = '';
  }
  const cols = Object.keys(values);
  run(`UPDATE ${req.key} SET ${cols.map(c => `${c} = ?`).join(', ')} WHERE id = ?`, ...Object.values(values), old.id);
  undo.remember(req.key, [[req.key, old]]);
  if ('photo' in values && values.photo !== old.photo) removeIfUnused(old.photo);
  res.redirect(`/admin/${req.key}?saved=1`);
});

router.post('/:key/:id/delete', lookup, (req, res) => {
  if (req.resource.fixed) throw Object.assign(new Error('Not allowed.'), { status: 405 });
  const row = get(`SELECT * FROM ${req.key} WHERE id = ?`, req.params.id);
  if (!row) return res.redirect(`/admin/${req.key}`);
  const child = { committees: ['members', 'committee_id'], categories: ['entries', 'category_id'] }[req.key];
  const children = child ? all(`SELECT * FROM ${child[0]} WHERE ${child[1]} = ?`, row.id) : [];
  run(`DELETE FROM ${req.key} WHERE id = ?`, row.id);
  undo.remember(req.key, [[req.key, row], ...children.map(c => [child[0], c])]);
  res.redirect(`/admin/${req.key}?saved=1`);
});

module.exports = router;
