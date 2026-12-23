const express = require('express');
const { all, get, run } = require('./db');
const i18n = require('./i18n');
const calendar = require('./calendar');
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');

// "/style.css?v=1a2b3c": a changed file gets a new address, so browsers never mix an old design with a new page.
const versions = Object.fromEntries(['style.css', 'calendar.js'].map(f => [f,
  createHash('sha1').update(fs.readFileSync(path.join(__dirname, '..', 'public', f))).digest('hex').slice(0, 8)]));

const sent = new Map(); // ip -> timestamps, for the contact form
const EVENT_ORDER = "ORDER BY event_date = '', event_date DESC, id DESC";
const members = id => all(`SELECT m.*, d.name AS district_name, d.name_ne AS district_name_ne FROM members m
  LEFT JOIN districts d ON d.slug = m.district WHERE committee_id = ? ORDER BY sort_order, m.id`, id);

// The same pages are served in English at / and in Nepali at /ne.
module.exports = lang => {
  const router = express.Router();
  const prefix = lang === 'ne' ? '/ne' : '';

  router.use((req, res, next) => {
    i18n.apply(res, lang);
    const query = req.originalUrl.includes('?') ? req.originalUrl.slice(req.originalUrl.indexOf('?')) : '';
    const site = (process.env.SITE_URL || `${req.protocol}://${req.get('host')}`).replace(/\/+$/, '');
    Object.assign(res.locals, {
      asset: f => `/${f}?v=${versions[f]}`,
      isStatic: process.env.STATIC_SITE === '1',
      abs: p => site + (p.startsWith('/') ? p : `/${p}`),
      s: Object.fromEntries(all('SELECT * FROM settings').map(x => [x.key, x.value])),
      categories: all('SELECT * FROM categories ORDER BY sort_order, id'),
      districts: all('SELECT * FROM districts ORDER BY id'),
      isAdmin: !!(req.session?.uid && get('SELECT 1 FROM admins WHERE id = ? AND session_version = ?', req.session.uid, req.session.ver ?? -1)),
      hasGallery: !!get('SELECT 1 FROM gallery'),
      path: req.path,
      u: p => (prefix + p).replace(/(.)\/$/, '$1'),
      otherLang: ((lang === 'ne' ? '' : '/ne') + req.path).replace(/(.)\/$/, '$1') + query,
    });
    next();
  });

  if (lang === 'en') {
    router.get('/robots.txt', (req, res) => res.type('text/plain').send(`User-agent: *\nAllow: /\nSitemap: ${res.locals.abs('/sitemap.xml')}\n`));
    router.get('/sitemap.xml', (req, res) => {
      const pages = ['/', '/events', '/committees', '/alumni', '/districts', '/places', '/calendar', '/calendar/academic', '/contact',
        ...(res.locals.hasGallery ? ['/gallery'] : []),
        ...res.locals.districts.map(d => `/districts/${d.slug}`),
        ...res.locals.categories.map(c => `/c/${c.id}`),
        ...all('SELECT id, slug FROM places').map(p => `/places/${p.slug || p.id}`),
        ...all('SELECT id, slug FROM posts WHERE hidden = 0').map(p => `/events/${p.slug || p.id}`)];
      const loc = p => encodeURI(res.locals.abs(p)).replace(/&/g, '&amp;');
      res.type('application/xml').send(`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${
        pages.flatMap(p => [p, `/ne${p}`.replace(/\/$/, '')]).map(p => `<url><loc>${loc(p)}</loc></url>`).join('\n')}\n</urlset>\n`);
    });
  }

  router.get('/', (req, res) => {
    const current = get('SELECT * FROM committees WHERE is_current = 1 ORDER BY sort_order DESC, id DESC');
    res.render('home', {
      title: '', current,
      members: current ? members(current.id).slice(0, 8) : [],
      posts: all(`SELECT * FROM posts WHERE hidden = 0 ${EVENT_ORDER} LIMIT 8`),
      // one place from each district first, then the next ones
      places: all(`SELECT * FROM (SELECT *, row_number() OVER (PARTITION BY district ORDER BY sort_order, id) AS turn FROM places WHERE photo <> '')
        ORDER BY turn, sort_order, id LIMIT 4`),
      photos: all('SELECT * FROM gallery ORDER BY id DESC LIMIT 8'),
    });
  });

  router.get('/events', (req, res) => {
    const years = new Map();
    for (const p of all(`SELECT * FROM posts WHERE hidden = 0 ${EVENT_ORDER}`)) {
      const y = p.event_date.slice(0, 4);
      if (!years.has(y)) years.set(y, []);
      years.get(y).push(p);
    }
    res.render('events', { title: 'Events', years });
  });
  router.get('/events/:id', (req, res, next) => {
    const p = get('SELECT * FROM posts WHERE (slug = ? OR id = ?) AND hidden = 0', req.params.id, req.params.id);
    if (!p) return next();
    res.render('event', { title: res.locals.tr(p, 'title'), desc: res.locals.tr(p, 'body'), image: p.photo, p });
  });
  router.get('/activities', (req, res) => res.redirect(301, `${prefix}/events`));

  router.get('/committees', (req, res) => res.render('committees', {
    title: 'Committees',
    list: all('SELECT * FROM committees ORDER BY is_current DESC, sort_order DESC, id DESC').map(c => ({ ...c, members: members(c.id) })),
  }));

  router.get('/alumni', (req, res) => {
    const q = String(req.query.q || '').trim().slice(0, 100);
    const district = String(req.query.district || '');
    const rows = all(`SELECT a.*, d.name AS district_name, d.name_ne AS district_name_ne FROM alumni a LEFT JOIN districts d ON d.slug = a.district
      WHERE (? = '' OR a.district = ?)
        AND (? = '' OR instr(lower(a.name || ' ' || a.name_ne || ' ' || a.batch || ' ' || a.faculty || ' ' || a.work || ' ' || a.work_ne || ' ' || a.city), lower(?)) > 0)
      ORDER BY a.batch DESC, a.name`, district, district, q, q);
    // Everyone from an earlier committee who is not in the current one, each name once. A new committee updates this by itself.
    const former = q || district ? [] : all(`SELECT m.name, max(m.name_ne) AS name_ne FROM members m JOIN committees c ON c.id = m.committee_id WHERE c.is_current = 0
      AND NOT EXISTS (SELECT 1 FROM members x JOIN committees y ON y.id = x.committee_id WHERE y.is_current = 1 AND lower(x.name) = lower(m.name))
      AND NOT EXISTS (SELECT 1 FROM alumni a WHERE lower(a.name) = lower(m.name)) GROUP BY lower(m.name) ORDER BY lower(m.name)`);
    res.render('alumni', { title: 'Alumni', former, rows, q, district, total: get('SELECT COUNT(*) n FROM alumni').n });
  });

  router.get('/districts', (req, res) => res.render('districts', { title: 'Districts' }));
  router.get('/districts/:slug', (req, res, next) => {
    const d = get('SELECT * FROM districts WHERE slug = ?', req.params.slug);
    if (!d) return next();
    res.render('district', {
      title: res.locals.tr(d, 'name'), desc: res.locals.tr(d, 'description'), image: d.photo, d,
      places: all('SELECT * FROM places WHERE district = ? ORDER BY sort_order, id', d.slug),
      photos: all('SELECT * FROM gallery WHERE district = ? ORDER BY id DESC', d.slug),
    });
  });

  for (const academic of [false, true]) router.get(academic ? '/calendar/academic' : '/calendar', (req, res) => {
    const { load, ...names } = calendar;
    const events = all("SELECT * FROM posts WHERE hidden = 0 AND event_date <> '' ORDER BY event_date DESC");
    res.render('calendar', { academic, events, years: load(events, academic), ...names,
      title: academic ? 'Academic calendar' : 'Nepali calendar',
      desc: res.locals.t(academic ? 'Class, exam and holiday dates of the Institute of Engineering.' : 'Public holidays, festivals and GAP events in one place.') });
  });
  router.get('/places', (req, res) => {
    const rows = all('SELECT * FROM places ORDER BY sort_order, id');
    res.render('places', { title: 'Places to visit',
      groups: res.locals.districts.map(d => ({ d, places: rows.filter(p => p.district === d.slug) })).filter(g => g.places.length) });
  });
  router.get('/places/:id', (req, res, next) => {
    const p = get('SELECT * FROM places WHERE slug = ? OR id = ?', req.params.id, req.params.id);
    if (!p) return next();
    res.render('place', { title: res.locals.tr(p, 'name'), desc: res.locals.tr(p, 'description'), image: p.photo, p, d: res.locals.districts.find(x => x.slug === p.district),
      more: all('SELECT * FROM places WHERE district = ? AND id <> ? ORDER BY sort_order, id', p.district, p.id) });
  });

  router.get('/gallery', (req, res) => {
    const albums = new Map();
    for (const p of all('SELECT * FROM gallery ORDER BY id DESC')) {
      const key = res.locals.tr(p, 'album') || res.locals.t('Other');
      if (!albums.has(key)) albums.set(key, []);
      albums.get(key).push(p);
    }
    res.render('gallery', { title: 'Gallery', albums });
  });

  router.get('/c/:id', (req, res, next) => {
    const c = get('SELECT * FROM categories WHERE id = ?', req.params.id);
    if (!c) return next();
    res.render('category', { title: res.locals.tr(c, 'name'), c, rows: all('SELECT * FROM entries WHERE category_id = ? ORDER BY sort_order, id', c.id) });
  });

  const contactPage = (res, extra = {}) => res.render('contact', {
    title: 'Contact', people: all('SELECT * FROM contacts ORDER BY sort_order, id'), ok: false, error: '', form: {}, ...extra,
  });
  router.get('/contact', (req, res) => contactPage(res, { ok: req.query.sent === '1' }));
  router.post('/contact', express.urlencoded({ extended: false, limit: '20kb' }), (req, res) => {
    const b = req.body || {};
    const text = (v, max) => String(v || '').replace(/\r\n/g, '\n').trim().slice(0, max);
    const form = { name: text(b.name, 100), contact: text(b.contact, 150), body: text(b.body, 2000) };
    if (b.website) return res.redirect(`${prefix}/contact?sent=1`); // honeypot for bots
    if (!form.name || !form.body) return contactPage(res.status(400), { error: 'Enter both your name and a message.', form });
    const now = Date.now();
    if (sent.size > 5000) for (const [ip, x] of sent) if (now - x.at(-1) >= 3600_000) sent.delete(ip);
    const recent = (sent.get(req.ip) || []).filter(x => now - x < 3600_000);
    if (recent.length >= 5) return contactPage(res.status(429), { error: 'Too many messages. Try again in an hour.', form });
    sent.set(req.ip, [...recent, now]);
    run('INSERT INTO messages (name, contact, body) VALUES (?,?,?)', form.name, form.contact, form.body);
    res.redirect(`${prefix}/contact?sent=1`);
  });

  router.use((req, res) => res.status(404).render('error', { title: '', missing: true, message: 'Page not found.' }));
  return router;
};
