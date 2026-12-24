const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'gap-'));
process.env.ADMIN_PASSWORD = 'test-only-password';
process.env.SEED = '0';
const sharp = require('sharp');
const app = require('../server');

let base, server, cookie = '';
test.before(() => new Promise(r => { server = app.listen(0, () => { base = `http://127.0.0.1:${server.address().port}`; r(); }); }));
test.after(() => { server.close(); fs.rmSync(process.env.DATA_DIR, { recursive: true, force: true }); });

async function req(url, opts = {}) {
  const res = await fetch(base + url, { redirect: 'manual', ...opts, headers: { cookie, ...opts.headers } });
  const set = res.headers.getSetCookie();
  if (set.length) cookie = set.map(c => c.split(';')[0]).join('; ');
  return { status: res.status, location: res.headers.get('location'), text: await res.text() };
}
const csrfOf = html => html.match(/name="_csrf" value="([^"]+)"/)[1];
const form = data => ({ method: 'POST', body: new URLSearchParams(data) });
const multipart = (data, files = []) => {
  const fd = new FormData();
  for (const [k, v] of Object.entries(data)) fd.append(k, v);
  for (const [k, buf, name] of files) fd.append(k, new Blob([buf]), name);
  return { method: 'POST', body: fd };
};

test('public pages load', async () => {
  for (const u of ['/', '/committees', '/alumni', '/events', '/districts', '/ne', '/ne/events', '/ne/committees', '/ne/contact', '/gallery', '/places', '/ne/places', '/calendar', '/ne/calendar', '/calendar/academic', '/ne/calendar/academic', '/contact', '/districts/gulmi', '/districts/palpa', '/districts/arghakhanchi']) {
    assert.strictEqual((await req(u)).status, 200, u);
  }
});

test('English is the default and every page links to its Nepali version', async () => {
  const en = (await req('/districts/gulmi')).text;
  assert.ok(en.includes('<html lang="en">') && en.includes('Tamghas') && en.includes('href="/ne/districts/gulmi"'));
  const ne = (await req('/ne/districts/gulmi')).text;
  assert.ok(ne.includes('<html lang="ne">') && ne.includes('तम्घास') && ne.includes('href="/districts/gulmi"') && ne.includes('href="/ne/events"'));
  assert.ok(!/[\u0900-\u097F]/.test((await req('/')).text.replace('>नेपाली</a>', '')), 'no Nepali left on the English home page');
  assert.strictEqual((await req('/nope')).status, 404);
  assert.ok((await req('/ne/nope')).text.includes('पेज भेटिएन'));
});

test('search engines get a sitemap, addresses and structured data', async () => {
  const map = (await req('/sitemap.xml')).text;
  assert.ok(map.includes(`${base}/ne/districts/palpa</loc>`) && !map.includes('/admin'));
  assert.ok((await req('/robots.txt')).text.includes(`Sitemap: ${base}/sitemap.xml`));
  const home = (await req('/ne')).text;
  assert.ok(home.includes(`rel="canonical" href="${base}/ne"`) && home.includes(`hreflang="en" href="${base}/"`));
  assert.strictEqual(JSON.parse(home.match(/ld\+json">(.*?)<\/script>/s)[1])['@graph'].length, 2);
  assert.ok((await req('/nope')).text.includes('noindex'));
});

test('every interface text has a Nepali translation', () => {
  const { ne } = require('../src/i18n');
  const { resources, districts, settings } = require('../src/resources');
  const used = new Set();
  const views = path.join(__dirname, '../views');
  for (const f of fs.readdirSync(views, { recursive: true }).filter(x => x.endsWith('.ejs'))) {
    for (const m of fs.readFileSync(path.join(views, f), 'utf8').matchAll(/\bt\('([^']+)'\)/g)) used.add(m[1]);
  }
  for (const f of ['admin.js', 'site.js', 'uploads.js']) {
    for (const m of fs.readFileSync(path.join(__dirname, '../src', f), 'utf8').matchAll(/(?:Error|fail|accountPage)\((?:res, )?'([^']+)'|(?:error|title|heading): '([^']+)'/g)) used.add(m[1] || m[2]);
  }
  for (const r of [...Object.values(resources), districts, { label: 'Site settings', fields: settings }]) {
    used.add(r.label); r.fields.forEach(x => used.add(x.label));
  }
  const committees = path.join(__dirname, '../content/committees');
  for (const f of fs.readdirSync(committees)) JSON.parse(fs.readFileSync(path.join(committees, f), 'utf8')).members.forEach(m => m.position_ne || used.add(m.position));
  assert.deepStrictEqual([...used].filter(x => !ne[x]), []);
});

test('admin requires login', async () => {
  assert.ok(!(await req('/')).text.includes('href="/admin"'), 'visitors see no admin link');
  for (const u of ['/admin', '/admin/members', '/admin/messages', '/admin/account']) {
    assert.strictEqual((await req(u)).location, '/admin/login', u);
  }
});

test('admin can add, show and delete content', async () => {
  let token = csrfOf((await req('/admin/login')).text);
  assert.strictEqual((await req('/admin/login', form({ _csrf: token, username: 'admin', password: 'wrong' }))).status, 401);
  assert.strictEqual((await req('/admin/login', form({ _csrf: token, username: 'admin', password: 'test-only-password' }))).location, '/admin');
  token = csrfOf((await req('/admin')).text);

  assert.strictEqual((await req('/admin/committees', multipart({ name: 'no token' }))).status, 403);
  await req('/admin/committees', multipart({ _csrf: token, name: 'परीक्षण कमिटी', term: '2082', is_current: '1' }));
  const png = await sharp({ create: { width: 40, height: 40, channels: 3, background: '#17543f' } }).png().toBuffer();
  const added = await req('/admin/members', multipart(
    { _csrf: token, committee_id: '1', name: '<script>x</script>', phone: '9800000000' }, [['photo', png, 'a.png']]));
  assert.strictEqual(added.location, '/admin/members?saved=1');
  const page = (await req('/committees')).text;
  assert.ok(page.includes('&lt;script&gt;'), 'name is escaped');
  assert.ok(!page.includes('9800000000'), 'private phone stays hidden');
  const photo = page.match(/\/uploads\/[\w-]+\.webp/)[0];
  assert.strictEqual((await req(photo)).status, 200);

  const bad = await req('/admin/gallery', multipart({ _csrf: token }, [['photo', Buffer.from('not an image'), 'x.jpg']]));
  assert.strictEqual(bad.status, 400);
  await req('/admin/gallery', multipart({ _csrf: token, album: 'a' }, [['photo', png, '1.png'], ['photo', png, '2.png']]));
  assert.strictEqual((await req('/gallery')).text.match(/<figure>/g).length, 2);

  await req('/admin/posts', multipart({ _csrf: token, title: 'Picnic', title_ne: 'वनभोज', event_date: '2026-07-22' }));
  assert.ok((await req('/events')).text.includes('22 July 2026') && (await req('/events')).text.includes('Picnic'));
  assert.ok((await req('/ne/events')).text.includes('वनभोज'));

  await req('/admin/places', multipart({ _csrf: token, name: 'Resunga', name_ne: 'रेसुङ्गा', district: 'gulmi', description: 'Hill', article: 'One.\n\nTwo.' }));
  assert.ok((await req('/places')).text.includes('href="/places/1"'));
  assert.ok((await req('/places/1')).text.includes('One.\n\nTwo.') && (await req('/ne/places/1')).text.includes('रेसुङ्गा'));
  assert.strictEqual((await req('/places/99')).status, 404);

  await req('/admin/categories', multipart({ _csrf: token, name: 'छात्रवृत्ति' }));
  await req('/admin/entries', multipart({ _csrf: token, category_id: '1', title: 'पहिलो' }));
  assert.ok((await req('/c/1')).text.includes('पहिलो'));

  await req('/admin/committees/1/delete', form({ _csrf: token }));
  assert.ok(!(await req('/committees')).text.includes('&lt;script&gt;'), 'committee and its members are gone');
  assert.ok((await req('/admin/committees')).text.includes('/admin/undo'));
  await req('/admin/undo', form({ _csrf: token }));
  assert.ok((await req('/committees')).text.includes('&lt;script&gt;'), 'undo brings back the committee with its members');
  assert.strictEqual((await req(photo)).status, 200, 'and their photos');
  await req('/admin/committees/1/delete', form({ _csrf: token }));

  await req('/admin/posts/1', multipart({ _csrf: token, title: 'Changed', event_date: '2026-07-22' }));
  assert.strictEqual((await req(photo)).status, 404, 'a deleted photo goes away with the next change');
  assert.ok((await req('/events')).text.includes('Changed'));
  await req('/admin/undo', form({ _csrf: token }));
  assert.ok((await req('/events')).text.includes('Picnic'), 'undo restores an edit');

  await req('/admin/settings', multipart({ _csrf: token, site_name: 'X', google_verification: '<meta name="google-site-verification" content="abc123">' }));
  assert.ok((await req('/')).text.includes('content="abc123"'));
  await req('/admin/undo', form({ _csrf: token }));
  assert.ok((await req('/')).text.includes('GAP Pulchowk') && !(await req('/')).text.includes('abc123'));
});

test('contact form stores a message', async () => {
  assert.strictEqual((await req('/contact', form({ name: 'A', body: 'hello' }))).location, '/contact?sent=1');
  assert.ok((await req('/admin/messages')).text.includes('hello'));
});

test('empty contact post, line breaks and logout', async () => {
  assert.strictEqual((await req('/contact', { method: 'POST' })).status, 400);
  const token = csrfOf((await req('/admin')).text);
  const body = 'a\r\n'.repeat(1000) + 'END';
  await req('/admin/posts', multipart({ _csrf: token, title: 'long', body }));
  assert.ok((await req('/events')).text.includes('END'));
  const copied = cookie;
  assert.ok((await req('/')).text.includes('href="/admin"'), 'a logged-in admin sees the link');
  await req('/admin/logout', form({ _csrf: token }));
  cookie = copied;
  assert.strictEqual((await req('/admin')).location, '/admin/login');
  const t = csrfOf((await req('/admin/login')).text);
  await req('/admin/login', form({ _csrf: t, username: 'admin', password: 'test-only-password' }));
});

test('every admin screen renders', async () => {
  const { resources } = require('../src/resources');
  for (const k of Object.keys(resources)) {
    assert.strictEqual((await req(`/admin/${k}`)).status, 200, k);
    assert.ok([200, 302].includes((await req(`/admin/${k}/new`)).status), k);
  }
  for (const u of ['/admin/districts', '/admin/districts/1', '/admin/settings', '/admin/account', '/admin/messages', '/admin/facebook']) {
    assert.strictEqual((await req(u)).status, 200, u);
  }
});

test('Facebook posts are imported once, summarised, and greetings stay hidden', async () => {
  process.env.FB_PAGE_TOKEN = 'test-token';
  const { sync } = require('../src/facebook');
  const { all, get, run } = require('../src/db');
  const png = await sharp({ create: { width: 40, height: 40, channels: 3, background: '#f0a04b' } }).png().toBuffer();
  const later = new Date(Date.now() + 60_000).toISOString();
  const from = { id: '1' };
  let posts = [];
  const auth = [];
  const fetchMock = async (url, opts) => {
    if (url.includes('fbcdn.net')) return new Response(png);
    auth.push(opts.headers.Authorization);
    assert.ok(!url.includes('test-token'), 'token stays out of the address');
    return Response.json(url.includes('/me/feed') ? { data: posts } : { id: '1' });
  };
  let fail = false;
  const summarize = async m => {
    if (fail) throw new Error('AI is down');
    return { is_event: !m.includes('Happy'), title: `S:${m.slice(0, 12)}`, title_ne: 'सारांश', body: 'Gist.', body_ne: 'सार।', event_date: m.includes('bad date') ? '2026-02-31' : '' };
  };
  const go = () => sync({ fetch: fetchMock, summarize, aiReady: () => true });
  const count = () => get('SELECT COUNT(*) n FROM posts').n;
  const before = count();
  posts = [{ id: '1_0', from, created_time: '2020-01-01T00:00:00+0000', message: 'old post' }];
  await go();
  assert.strictEqual(count(), before, 'posts from before connecting are not imported');

  posts = [
    { id: '1_1', from, created_time: later, message: 'Robotics day bad date', permalink_url: 'https://www.facebook.com/x/1', full_picture: 'https://scontent.fbcdn.net/a.png' },
    { id: '1_2', from, created_time: later, message: 'Happy Dashain' },
    { id: '1_3', from: { id: '99' }, created_time: later, message: 'visitor spam' },
    { id: '1_4', from, created_time: later },
  ];
  assert.deepStrictEqual(await go(), { added: 2, errors: [] });
  assert.strictEqual((await go()).added, 0, 'second run adds nothing');
  const shown = (await req('/events')).text;
  assert.ok(shown.includes('S:Robotics day') && !shown.includes('S:Happy') && !shown.includes('visitor'));
  const row = get("SELECT * FROM posts WHERE title LIKE 'S:Robotics%'");
  assert.ok(row.photo && row.event_date !== '2026-02-31' && row.link === 'https://www.facebook.com/x/1');
  const hidden = get("SELECT * FROM posts WHERE title LIKE 'S:Happy%'");
  assert.strictEqual((await req(`/events/${hidden.id}`)).status, 404);

  run('DELETE FROM posts WHERE id = ?', row.id);
  assert.strictEqual((await go()).added, 0, 'a deleted post does not come back');

  posts = [{ id: '1_5', from, created_time: later, message: 'New program' }];
  fail = true;
  assert.strictEqual((await go()).errors.length, 1);
  fail = false;
  assert.strictEqual((await go()).added, 1, 'a failed post is retried');
  assert.ok(auth.every(a => a === 'Bearer test-token'));
  delete process.env.FB_PAGE_TOKEN;
});

test('only web links are accepted', () => {
  const { safeUrl } = require('../src/db');
  for (const bad of ['javascript:alert(1)', ' JavaScript:alert(1)', 'data:text/html,x', 'vbscript:x']) assert.strictEqual(safeUrl(bad), '', bad);
  assert.strictEqual(safeUrl('www.facebook.com/x'), 'https://www.facebook.com/x');
  assert.strictEqual(safeUrl('https://a.b'), 'https://a.b');
});

test('GitHub import writes new posts as content files, once', async () => {
  const { execFileSync } = require('node:child_process');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gap-content-'));
  fs.writeFileSync(path.join(dir, 'facebook.json'), JSON.stringify({ since: '2026-01-01T00:00:00Z', seen: ['1_1'], checked: new Date().toISOString() }));
  const code = `const png = require('sharp')({ create: { width: 40, height: 40, channels: 3, background: '#f0a04b' } }).png().toBuffer();
    globalThis.fetch = async (url, o) => {
      if (url.includes('fbcdn.net')) return new Response(await png);
      if (url.includes('generativelanguage')) { if (o.headers['x-goog-api-key'] !== 'k') throw new Error('key'); return Response.json({ candidates: [{ finishReason: 'STOP', content: { parts: [{ text: JSON.stringify({ is_event: true, title: 'Robotics Day!', title_ne: 'रोबोटिक्स', body: 'Gist.', body_ne: 'सार।', event_date: '' }) }] } }] }); }
      return Response.json(url.includes('/me/feed') ? { data: ['1_1', '1_2'].map(id => ({ id, from: { id: '1' }, created_time: '2026-12-20T20:00:00+0000', message: 'x', full_picture: 'https://a.fbcdn.net/a.png' })) } : { id: '1' });
    };
    require('./scripts/facebook-import')();`;
  const go = () => execFileSync(process.execPath, ['--no-warnings', '-e', code], { cwd: path.join(__dirname, '..'), encoding: 'utf8',
    env: { ...process.env, FB_PAGE_TOKEN: 't', GEMINI_API_KEY: 'k', CONTENT_DIR: dir } });
  assert.match(go(), /1 new posts/);
  const [file] = fs.readdirSync(path.join(dir, 'events'));
  assert.strictEqual(file, '2026-12-21-robotics-day.json');
  const e = JSON.parse(fs.readFileSync(path.join(dir, 'events', file), 'utf8'));
  assert.ok(e.hidden === false && e.title_ne === 'रोबोटिक्स' && fs.existsSync(path.join(dir, e.photo)));
  assert.match(go(), /0 new posts/);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('the Nepali calendar matches known dates', () => {
  const { load } = require('../src/calendar');
  const [y] = load([{ id: 1, title: 'X', event_date: '2027-01-15' }]);
  assert.strictEqual(y.months.flatMap(m => m.weeks.flat().filter(Boolean)).length, 365);
  assert.ok(y.months[9].first === '2027-01-15' && y.months[11].last === '2027-04-13');
  const magh1 = y.months[9].weeks[0].find(Boolean);
  assert.strictEqual(y.months[9].weeks[0].indexOf(magh1), 5, 'Magh 1 is a Friday');
  assert.deepStrictEqual(magh1.on.map(o => o.kind), ['holiday', 'gap']);
  assert.ok(y.months[6].occasions.some(o => o.title === 'Dashain holiday'), 'a holiday that started last month is still listed');
  const [a] = load([], true);
  const day = iso => a.months.flatMap(m => m.weeks.flat()).find(c => c?.iso === iso).on.map(o => o.kind);
  assert.deepStrictEqual([day('2026-11-30'), day('2026-12-01'), day('2027-03-26'), day('2027-03-29')], [[], ['class'], ['class', 'academic'], ['exam']], 'Mangsir 15 to Chaitra 12, exams from Chaitra 15');
});

test('a summary with a number the post does not have stays hidden', () => {
  const { review } = require('../src/facebook');
  const s = { is_event: true, title: 'Photo contest 2026', title_ne: 'फोटो प्रतियोगिता २०२६', body: 'x', body_ne: 'romanized', event_date: '2026-11-17' };
  const good = review(s, 'Photo contest 2026, no: 04', '2026-11-17');
  assert.equal(good.is_event, true);
  assert.equal(good.body_ne, '');
  assert.equal(good.event_date, '');
  assert.equal(review({ ...s, title_ne: 'फोटो प्रतियोगिता २०८१' }, 'Photo contest 2026', '2026-11-17').is_event, false);
  assert.equal(review(s, 'Photo contest on 17 Nov 2026', '2026-11-10').event_date, '2026-11-17');
  assert.equal(review({ ...s, event_date: '2026-11-17T07:00:00' }, 'Photo contest on 17 Nov 2026', '2026-11-10').event_date, '2026-11-17');
  assert.equal(review({ ...s, event_date: '2083-02-05' }, 'Photo contest 2026, Jestha 5', '2026-11-10').event_date, '');
  assert.equal(review(s, 'Photo contest 2026. Happy Tihar!', '2026-11-10').is_event, false);
});
