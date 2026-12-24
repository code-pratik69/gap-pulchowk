// Free automation for the GitHub Pages site: run by .github/workflows/facebook.yml.
// Copies new posts of the Facebook page into content/events, where Pages CMS can edit them.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

if (!process.env.FB_PAGE_TOKEN) { console.log('FB_PAGE_TOKEN is not set yet, nothing to do.'); process.exit(0); }
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'gap-fb-'));
process.env.SEED = '0';
const { all, run, UPLOAD_DIR } = require('../src/db');
const { sync, summarize } = require('../src/facebook');

const CONTENT = process.env.CONTENT_DIR || path.join(__dirname, '..', 'content');
const STATE = path.join(CONTENT, 'facebook.json');
const old = fs.existsSync(STATE) ? JSON.parse(fs.readFileSync(STATE, 'utf8')) : { since: '', seen: [], checked: '' };
const slugify = s => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'post';

async function main(deps) {
  if (old.since) run('INSERT INTO settings (key, value) VALUES (?, ?)', 'fb_since', old.since);
  for (const id of old.seen) run('INSERT OR IGNORE INTO fb_seen (fb_id) VALUES (?)', id);
  const result = await sync(deps);
  for (const p of all('SELECT * FROM posts ORDER BY id')) {
    let slug = `${p.event_date}-${slugify(p.title)}`;
    for (let i = 2; fs.existsSync(path.join(CONTENT, 'events', `${slug}.json`)); i++) slug = `${p.event_date}-${slugify(p.title)}-${i}`;
    let photo = '';
    if (p.photo) {
      photo = `/photos/events/${slug}.webp`;
      fs.mkdirSync(path.join(CONTENT, 'photos/events'), { recursive: true });
      fs.copyFileSync(path.join(UPLOAD_DIR, p.photo), path.join(CONTENT, photo));
    }
    fs.mkdirSync(path.join(CONTENT, 'events'), { recursive: true });
    fs.writeFileSync(path.join(CONTENT, 'events', `${slug}.json`), `${JSON.stringify({
      title: p.title, title_ne: p.title_ne, event_date: p.event_date, photo, body: p.body, body_ne: p.body_ne, link: p.link, hidden: !!p.hidden }, null, 2)}\n`);
  }
  const since = all("SELECT value FROM settings WHERE key = 'fb_since'")[0]?.value || '';
  const seen = all('SELECT fb_id FROM fb_seen ORDER BY rowid').map(x => x.fb_id).slice(-300);
  // GitHub turns scheduled jobs off after 60 days without a commit, so leave a mark once a month.
  const stale = Date.now() - Date.parse(old.checked || 0) > 25 * 24 * 3600_000;
  if (stale || since !== old.since || seen.join() !== old.seen.join()) {
    fs.writeFileSync(STATE, `${JSON.stringify({ since, checked: new Date().toISOString(), seen }, null, 2)}\n`);
  }
  console.log(`${result.added} new posts`);
  // "Run workflow" by hand also tries the AI key on a made-up post. Nothing is saved.
  if (process.env.GITHUB_EVENT_NAME === 'workflow_dispatch') {
    if (!process.env.GROQ_API_KEY && !process.env.GEMINI_API_KEY) console.log('AI test: no AI key is set');
    else {
      try {
        const s = await summarize('GAP Pulchowk is organising a futsal tournament for all members on 2 January 2027 at 7 AM. Come and support your team! #GAP', new Date().toISOString());
        console.log('AI test:', s ? JSON.stringify(s) : 'no usable answer');
      } catch (e) { console.log('AI test failed:', e.message); process.exitCode = 1; }
    }
  }
  if (result.errors.length) process.exitCode = 1; // GitHub then emails the owner
}
module.exports = main;
if (require.main === module) main();
