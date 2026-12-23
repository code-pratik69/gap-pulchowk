// Writes the public pages as plain files, for free hosting on GitHub Pages: npm run export
// The admin panel, the contact form and the Facebook sync need the real server and are left out.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const SITE = (process.env.SITE_URL || 'http://localhost:3000').replace(/\/+$/, '');
const BASE = new URL(SITE).pathname.replace(/\/$/, ''); // "/gap-pulchowk" on github.io, "" on an own domain
const OUT = path.join(__dirname, '..', 'dist');
process.env.DATA_DIR ||= fs.mkdtempSync(path.join(os.tmpdir(), 'gap-export-'));
process.env.SITE_URL = SITE;
process.env.STATIC_SITE = '1';
process.env.ADMIN_PASSWORD ||= require('node:crypto').randomBytes(16).toString('hex'); // not used here
const sharp = require('sharp');
const app = require('../server');
const { UPLOAD_DIR } = require('../src/db');

const root = p => p.replace(/((?:href|src|action)=")\/(?!\/)/g, `$1${BASE}/`);
const css = p => p.replace(/url\((["']?)\/(?!\/)/g, `url($1${BASE}/`);

const server = app.listen(0, async () => {
  try {
    const origin = `http://127.0.0.1:${server.address().port}`;
    const read = async (p, status = 200) => {
      const r = await fetch(origin + p);
      if (r.status !== status) throw new Error(`${p}: ${r.status}`);
      return r.text();
    };
    fs.rmSync(OUT, { recursive: true, force: true });
    const save = (file, text) => { const f = path.join(OUT, file); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); };

    const map = await read('/sitemap.xml');
    const pages = [...map.matchAll(/<loc>(.*?)<\/loc>/g)].map(m => decodeURI(m[1]).slice(SITE.length) || '/');
    for (const p of pages) {
      const html = root(await read(p));
      save(p === '/' ? 'index.html' : `${p.slice(1)}.html`, html);
      // /events is both a page and a folder, so it must also work with a slash at the end
      if (p !== '/' && pages.some(x => x.startsWith(`${p}/`))) save(`${p.slice(1)}/index.html`, html);
    }
    save('404.html', root(await read('/not-found', 404)));
    save('sitemap.xml', map);
    save('robots.txt', await read('/robots.txt'));
    save('.nojekyll', '');

    const pub = path.join(__dirname, '..', 'public');
    fs.cpSync(pub, OUT, { recursive: true });
    save('style.css', css(fs.readFileSync(path.join(pub, 'style.css'), 'utf8')));
    // Photos straight from a phone are huge and carry their GPS position: make them smaller and drop that data.
    fs.mkdirSync(path.join(OUT, 'uploads'), { recursive: true });
    for (const f of fs.readdirSync(UPLOAD_DIR)) {
      const from = path.join(UPLOAD_DIR, f), to = path.join(OUT, 'uploads', f);
      try {
        if (!['jpeg', 'png', 'webp'].includes((await sharp(from).metadata()).format)) throw new Error('not a JPG, PNG or WEBP');
        await sharp(from).rotate().resize({ width: 1600, height: 1600, fit: 'inside', withoutEnlargement: true }).toFile(to);
      }
      catch (e) { console.error(`Unreadable photo ${f}: ${e.message}`); }
    }
    for (const [name, pkg] of [['tiro', '@fontsource/tiro-devanagari-hindi'], ['anek', '@fontsource-variable/anek-devanagari']]) {
      const from = path.join(__dirname, '..', 'node_modules', pkg);
      const file = name === 'tiro' ? '400.css' : 'wght.css';
      fs.mkdirSync(path.join(OUT, 'fonts', name, 'files'), { recursive: true });
      const sheet = fs.readFileSync(path.join(from, file), 'utf8').replace(/, url\([^)]*\.woff\) format\(.woff.\)/g, '');
      fs.writeFileSync(path.join(OUT, 'fonts', name, file), sheet);
      for (const [, f] of sheet.matchAll(/\.\/files\/([\w-]+\.woff2)/g)) fs.copyFileSync(path.join(from, 'files', f), path.join(OUT, 'fonts', name, 'files', f));
    }
    console.log(`${pages.length} pages written to dist/ for ${SITE}`);
  } catch (e) { console.error(e); process.exitCode = 1; } finally { server.close(); server.closeAllConnections(); }
});
