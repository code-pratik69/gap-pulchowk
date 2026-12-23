// npm run facebook-token : turns a short Graph API Explorer token into a long-lived Page token and saves it in .env
const fs = require('node:fs');
const path = require('node:path');
const readline = require('node:readline/promises');
const GRAPH = `https://graph.facebook.com/${process.env.FB_VERSION || 'v25.0'}`;
const ENV = path.join(__dirname, '..', '.env');

async function call(pathname, params, token) {
  const res = await fetch(`${GRAPH}/${pathname}?${new URLSearchParams(params)}`, token ? { headers: { Authorization: `Bearer ${token}` } } : {});
  const data = await res.json();
  if (data.error) throw new Error(data.error.message);
  return data;
}
(async () => {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  const ask = async q => (await rl.question(q)).trim();
  try {
    const id = await ask('App ID: ');
    const secret = await ask('App secret: ');
    const short = await ask('Token from Graph API Explorer: ');
    const user = await call('oauth/access_token', { grant_type: 'fb_exchange_token', client_id: id, client_secret: secret, fb_exchange_token: short });
    const { data = [] } = await call('me/accounts', { fields: 'id,name,access_token', limit: 100 }, user.access_token);
    if (!data.length) throw new Error('No Page found. Give the token access to the GAP page and try again.');
    data.forEach((p, i) => console.log(`${i + 1}. ${p.name}`));
    const page = data[data.length === 1 ? 0 : Number(await ask('Which page? Number: ')) - 1];
    if (!page) throw new Error('No such number.');
    const old = fs.existsSync(ENV) ? fs.readFileSync(ENV, 'utf8').split('\n').filter(l => !l.startsWith('FB_PAGE_TOKEN=')).join('\n').trimEnd() : '';
    fs.writeFileSync(ENV, `${old}${old ? '\n' : ''}FB_PAGE_TOKEN=${page.access_token}\n`, { mode: 0o600 });
    console.log(`Connected to "${page.name}". The token is saved in .env. Restart the site with npm start.`);
  } catch (e) { console.error(`Could not connect: ${e.message}`); process.exitCode = 1; } finally { rl.close(); }
})();
