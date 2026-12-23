// Remembers the last admin change so that it can be taken back. Only one step is kept.
const { db, all, get, run } = require('./db');
const { removeIfUnused } = require('./uploads');

const DAY = 24 * 3600_000;
const read = () => { const r = get('SELECT * FROM undo'); return r && { ...r, rows: JSON.parse(r.data) }; };
const photos = rows => rows.flatMap(([, row]) => Object.values(row)).filter(v => /^[\w-]+\.(webp|jpe?g|png)$/.test(v));

function clear() {
  const u = read();
  run('DELETE FROM undo');
  if (u) photos(u.rows).forEach(removeIfUnused);
}
// rows: [[table, row as it was], ...], parents first
function remember(page, rows) {
  clear();
  run('INSERT INTO undo (page, data, at) VALUES (?, ?, ?)', page, JSON.stringify(rows), Date.now());
}
function pending(page) {
  const u = read();
  if (u && Date.now() - u.at > DAY) { clear(); return false; }
  return !!u && u.page === page;
}
function restore() {
  const u = read();
  if (!u) return '';
  const replaced = [];
  db.exec('BEGIN');
  try {
    for (const [table, row] of u.rows) {
      const id = table === 'settings' ? 'key' : 'id';
      const now = get(`SELECT * FROM ${table} WHERE ${id} = ?`, row[id]);
      if (now) replaced.push([table, now]);
      const cols = Object.keys(row);
      run(`INSERT INTO ${table} (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})
        ON CONFLICT(${id}) DO UPDATE SET ${cols.map(c => `${c} = excluded.${c}`).join(',')}`, ...Object.values(row));
    }
    run('DELETE FROM undo');
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }
  photos(replaced).forEach(removeIfUnused);
  return u.page;
}
module.exports = { remember, clear, pending, restore };
