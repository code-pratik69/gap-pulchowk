// Shows one month at a time, marks today (Nepal time) and filters by category.
// Without JavaScript the page simply lists every month.
(() => {
  const root = document.getElementById('calendar');
  if (!root) return;
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kathmandu' }).format(new Date());
  const months = [...root.querySelectorAll('.month')];
  const links = [...root.querySelectorAll('.months a')];
  const show = id => {
    if (!months.some(m => m.id === id)) return;
    months.forEach(m => { m.hidden = m.id !== id; });
    links.forEach(a => (a.hash === `#${id}` ? a.setAttribute('aria-current', 'true') : a.removeAttribute('aria-current')));
  };
  root.querySelectorAll('.months a, .step').forEach(a => a.addEventListener('click', e => { e.preventDefault(); history.replaceState(null, '', a.hash); show(a.hash.slice(1)); }));
  const now = months.find(m => m.dataset.first <= today && today <= m.dataset.last);
  show(location.hash.slice(1)); // a shared link to one month
  if (!months.some(m => m.hidden)) show((now || months[0]).id);
  const back = root.querySelector('.to-today');
  if (now) { back.hidden = false; back.addEventListener('click', () => { history.replaceState(null, '', location.pathname); show(now.id); }); }
  const cell = root.querySelector(`td[data-date="${today}"]`);
  if (cell) { cell.classList.add('today'); cell.setAttribute('aria-current', 'date'); }

  const next = root.querySelector('.next');
  const seen = new Set();
  const coming = [...root.querySelectorAll('.month li[data-date]')].filter(li => {
    const key = li.dataset.date + li.textContent;
    if (li.dataset.end < today || seen.has(key)) return false;
    seen.add(key);
    return true;
  }).slice(0, 4);
  coming.forEach(li => next.querySelector('ul').append(li.cloneNode(true)));
  next.hidden = !coming.length;

  let picked = '';
  root.querySelectorAll('.kind').forEach(b => b.addEventListener('click', () => {
    picked = picked === b.dataset.kind ? '' : b.dataset.kind;
    root.querySelectorAll('.kind').forEach(x => x.setAttribute('aria-pressed', String(x.dataset.kind === picked)));
    root.querySelectorAll('.month li[data-kind]').forEach(li => { li.hidden = !!picked && li.dataset.kind !== picked; });
    root.querySelectorAll('td[data-date]').forEach(td => td.classList.toggle('dim', !!picked && !td.dataset.kinds.split(' ').includes(picked)));
  }));
})();
