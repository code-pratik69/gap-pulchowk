// The Nepali (Bikram Sambat) calendar, from content/calendar/<year>.json.
// Each file holds the first AD day of the BS year, the length of its 12 months, and the occasions.
const fs = require('node:fs');
const path = require('node:path');

const DIR = path.join(__dirname, '..', 'content', 'calendar');
const MONTHS = [['Baisakh', 'वैशाख'], ['Jestha', 'जेठ'], ['Asar', 'असार'], ['Saun', 'साउन'], ['Bhadau', 'भदौ'], ['Asoj', 'असोज'],
  ['Kartik', 'कात्तिक'], ['Mangsir', 'मंसिर'], ['Poush', 'पुस'], ['Magh', 'माघ'], ['Falgun', 'फागुन'], ['Chaitra', 'चैत']];
const AD = [['Jan', 'जनवरी'], ['Feb', 'फेब्रुअरी'], ['Mar', 'मार्च'], ['Apr', 'अप्रिल'], ['May', 'मे'], ['Jun', 'जुन'], ['Jul', 'जुलाई'],
  ['Aug', 'अगस्ट'], ['Sep', 'सेप्टेम्बर'], ['Oct', 'अक्टोबर'], ['Nov', 'नोभेम्बर'], ['Dec', 'डिसेम्बर']];
const WEEK = [['Sun', 'आइत'], ['Mon', 'सोम'], ['Tue', 'मंगल'], ['Wed', 'बुध'], ['Thu', 'बिही'], ['Fri', 'शुक्र'], ['Sat', 'शनि']];
// In order of importance: a day with several occasions takes the colour of the first one.
const KINDS = [['holiday', 'Holiday for all'], ['some', 'Holiday for some'], ['gap', 'GAP event'], ['academic', 'Campus and exams'],
  ['exam', 'Exam'], ['entrance', 'Entrance exam'], ['break', 'Campus break'], ['festival', 'Festival'], ['day', 'Special day'], ['class', 'Classes']];
// The academic calendar leaves out festivals and special days, so that classes and exams stand out.
const ACADEMIC = ['holiday', 'some', 'gap', 'academic', 'exam', 'entrance', 'break', 'class'];

const DAY = 24 * 3600_000;
const isDate = v => /^\d{4}-\d{2}-\d{2}$/.test(v) && new Date(v).toJSON()?.startsWith(v);
const plus = (iso, n) => new Date(Date.parse(iso) + n * DAY).toISOString().slice(0, 10);

function load(events, academic = false) {
  const latest = fs.existsSync(DIR) ? fs.readdirSync(DIR).filter(f => /^\d{4}\.json$/.test(f)).sort() : [];
  return latest.map(f => {
    const c = JSON.parse(fs.readFileSync(path.join(DIR, f), 'utf8'));
    const all = academic ? [...(c.occasions || []), ...(c.academic || [])].filter(o => ACADEMIC.includes(o?.kind)) : c.occasions || [];
    const own = all.filter(o => o && o.title && isDate(o.date) && KINDS.some(([k]) => k === o.kind))
      .map(o => ({ ...o, end: isDate(o.end) && o.end > o.date ? o.end : o.date }));
    const gap = events.filter(e => isDate(e.event_date)).map(e => ({ date: e.event_date, end: e.event_date, kind: 'gap', title: e.title, title_ne: e.title_ne, photo: e.photo, href: `/events/${e.slug || e.id}` }));
    const rank = o => KINDS.findIndex(([k]) => k === o.kind);
    const list = [...own, ...gap].sort((a, b) => a.date.localeCompare(b.date) || rank(a) - rank(b));

    const starts = [];
    c.months.reduce((at, n) => { starts.push(at); return plus(at, n); }, c.start);
    const toBs = iso => {
      const m = starts.findLastIndex(s => s <= iso);
      return m < 0 || iso >= plus(starts[11], c.months[11]) ? null : { month: m, day: (Date.parse(iso) - Date.parse(starts[m])) / DAY + 1 };
    };
    return { year: c.year, months: c.months.map((length, m) => {
      const first = starts[m], last = plus(first, length - 1);
      const occasions = list.filter(o => o.date <= last && o.end >= first).map(o => ({ ...o, bs: toBs(o.date), bsEnd: toBs(o.end) }));
      const days = Array.from({ length }, (_, i) => {
        const iso = plus(first, i);
        return { iso, day: i + 1, ad: Number(iso.slice(8)), adMonth: Number(iso.slice(5, 7)) - 1, on: occasions.filter(o => o.date <= iso && o.end >= iso) };
      });
      const blanks = new Date(first).getUTCDay();
      const cells = [...Array(blanks).fill(null), ...days];
      while (cells.length % 7) cells.push(null);
      return { index: m, first, last, occasions, weeks: Array.from({ length: cells.length / 7 }, (_, w) => cells.slice(w * 7, w * 7 + 7)) };
    }) };
  });
}
module.exports = { load, MONTHS, AD, WEEK, KINDS };
