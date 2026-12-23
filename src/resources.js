// Every admin-editable list is described here, in English; src/i18n.js holds the Nepali.
// Columns listed in BILINGUAL (db.js) automatically get a second, Nepali input.
const { all, BILINGUAL } = require('./db');

const f = (name, label, type = 'text', extra = {}) => ({ name, label, type, ...extra });
const pairFields = (columns, fields) => fields.flatMap(x => (columns.includes(x.name)
  ? [{ ...x, tag: 'English' }, { ...x, name: `${x.name}_ne`, tag: 'नेपाली', required: false, nepali: true }] : [x]));

const districtOptions = () => [['', '—'], ...all('SELECT slug, name FROM districts').map(d => [d.slug, d.name])];
const committeeOptions = () => all('SELECT id, name FROM committees ORDER BY sort_order DESC, id DESC').map(c => [String(c.id), c.name]);
const categoryOptions = () => all('SELECT id, name FROM categories ORDER BY sort_order, id').map(c => [String(c.id), c.name]);
const order = f('sort_order', 'Order (smaller number first)', 'number');
const photo = f('photo', 'Photo', 'photo');
const district = f('district', 'District', 'select', { options: districtOptions });
const req = { required: true };

const resources = {
  posts: { label: 'Events', orderBy: 'event_date DESC, id DESC',
    fields: [f('title', 'Title', 'text', req), f('event_date', 'Date', 'date'), f('body', 'Description', 'textarea'),
      f('link', 'Facebook or Instagram post link', 'url'), f('hidden', 'Hide from the website', 'checkbox'), photo] },
  committees: { label: 'Committees', orderBy: 'sort_order DESC, id DESC',
    fields: [f('name', 'Committee name', 'text', req), f('term', 'Term'), f('is_current', 'This is the current committee', 'checkbox'),
      f('description', 'Description', 'textarea'), photo, f('sort_order', 'Order (larger number first)', 'number')] },
  members: { label: 'Committee members', orderBy: 'committee_id DESC, sort_order, id', needs: 'committees',
    fields: [f('committee_id', 'Committee', 'select', { options: committeeOptions, required: true, sticky: true }),
      f('name', 'Name', 'text', req), f('position', 'Position'), district, f('batch', 'Batch'), f('faculty', 'Faculty'),
      f('phone', 'Phone'), f('email', 'Email', 'email'),
      f('show_contact', 'Show phone and email publicly (only with their permission)', 'checkbox'), photo, order] },
  alumni: { label: 'Alumni', orderBy: 'batch DESC, name',
    fields: [f('name', 'Name', 'text', req), f('batch', 'Batch'), f('faculty', 'Faculty'), district, f('work', 'Current work'),
      f('city', 'City'), f('link', 'LinkedIn or website', 'url'), f('message', 'Message to juniors', 'textarea'), photo] },
  places: { label: 'Places', orderBy: 'district, sort_order, id',
    fields: [f('name', 'Place name', 'text', req), { ...district, required: true }, f('description', 'Short summary (shown on the card)', 'textarea'),
      f('article', 'Article (leave an empty line between paragraphs)', 'textarea'), photo, f('photo_caption', 'Photo caption'),
      f('photo_credit', 'Photo credit (who took it)'), f('photo_link', 'Link to the original photo', 'url'), order] },
  gallery: { label: 'Gallery', orderBy: 'id DESC', multiPhoto: true,
    fields: [{ ...photo, required: true }, f('caption', 'Caption'), f('album', 'Album'), district, f('taken_on', 'Date', 'date')] },
  contacts: { label: 'Contact people', orderBy: 'sort_order, id',
    fields: [f('name', 'Name', 'text', req), f('role', 'Role'), f('phone', 'Phone'), f('email', 'Email', 'email'), order] },
  categories: { label: 'Categories', orderBy: 'sort_order, id',
    fields: [f('name', 'Category name', 'text', req), f('description', 'Description', 'textarea'), order] },
  entries: { label: 'Category items', orderBy: 'category_id, sort_order, id', needs: 'categories',
    fields: [f('category_id', 'Category', 'select', { options: categoryOptions, required: true, sticky: true }),
      f('title', 'Title', 'text', req), f('subtitle', 'Subtitle'), f('description', 'Description', 'textarea'), f('link', 'Link', 'url'), photo, order] },
};
for (const [key, r] of Object.entries(resources)) r.fields = pairFields(BILINGUAL[key], r.fields);

const districts = { label: 'Districts', fixed: true, orderBy: 'id', fields: pairFields(BILINGUAL.districts, [
  f('name', 'District', 'text', req), f('headquarters', 'Headquarters'), f('area', 'Area'), f('population', 'Population (2021)'),
  f('description', 'Description', 'textarea'), photo]) };

const settings = pairFields(['site_name', 'tagline', 'about', 'address'], [
  f('site_name', 'Site name'), f('tagline', 'Tagline'), f('about', 'About', 'textarea'), f('address', 'Address'), f('email', 'Email', 'email'),
  f('facebook', 'Facebook page link', 'url'), f('instagram', 'Instagram link', 'url'), f('google_verification', 'Google Search Console code'), f('hero_photo', 'Home page photo', 'photo')]);

module.exports = { resources, districts, settings };
