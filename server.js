const path = require('node:path');
const fs = require('node:fs');
const crypto = require('node:crypto');
const express = require('express');
const cookieSession = require('cookie-session');
const { ensureAdmin, DATA_DIR, UPLOAD_DIR } = require('./src/db');

ensureAdmin();

// Keep a stable session secret across restarts.
function sessionSecret() {
  if (process.env.SESSION_SECRET) return process.env.SESSION_SECRET;
  const file = path.join(DATA_DIR, 'session-secret');
  if (!fs.existsSync(file)) fs.writeFileSync(file, crypto.randomBytes(32).toString('hex'), { mode: 0o600 });
  return fs.readFileSync(file, 'utf8');
}

const app = express();
const production = process.env.NODE_ENV === 'production';
app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));
app.disable('x-powered-by');
if (production) app.set('trust proxy', 1);

app.use((req, res, next) => {
  res.set({
    'Content-Security-Policy': "default-src 'self'; img-src 'self' blob:; frame-ancestors 'none'; base-uri 'self'; form-action 'self'",
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
  });
  if (production) res.set('Strict-Transport-Security', 'max-age=15552000');
  next();
});

app.use(express.static(path.join(__dirname, 'public'), { maxAge: '1h' }));
app.use('/fonts/tiro', express.static(path.join(__dirname, 'node_modules/@fontsource/tiro-devanagari-hindi'), { maxAge: '30d' }));
app.use('/fonts/anek', express.static(path.join(__dirname, 'node_modules/@fontsource-variable/anek-devanagari'), { maxAge: '30d' }));
app.use('/uploads', express.static(UPLOAD_DIR, { maxAge: '30d', immutable: true }));
app.use(cookieSession({
  name: 'gap', keys: [sessionSecret()], maxAge: 8 * 3600_000,
  httpOnly: true, sameSite: 'lax', secure: production,
}));

app.use('/admin', require('./src/admin'));
app.use('/ne', require('./src/site')('ne'));
app.use('/', require('./src/site')('en'));

app.use((err, req, res, next) => {
  const status = err.status || 500;
  if (status >= 500) console.error(err);
  if (res.headersSent) return next(err);
  const limits = { LIMIT_FILE_SIZE: 'Each photo must be under 10 MB.', LIMIT_FILE_COUNT: 'Upload at most 20 photos at once.' };
  const message = status >= 500 ? 'Something went wrong.' : limits[err.code] || err.message;
  const t = res.locals.t || (x => x);
  res.status(status).type('text/plain; charset=utf-8').send(t(message));
});

const port = process.env.PORT || 3000;
if (require.main === module) {
  app.listen(port, () => console.log(`http://localhost:${port}  (admin: /admin)`));
  require('./src/facebook').start();
}
module.exports = app;
