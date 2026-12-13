// Automations dashboard (/admin/automations): create and edit comment-to-DM automations without touching flows.json.
// One self-contained page: plain JavaScript talks to /admin/api/* (same admin login). The form covers the
// common shape (public reply, DM with a "tap" button, link message, optional follow-up); anything else
// written by hand in flows.json is listed as "custom" and kept as it is.

import type { Config } from './config.ts';

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

export function renderAutomations(cfg: Config): string {
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Automations · ${esc(cfg.businessName)}</title><style>${STYLE}</style></head><body>
<header><h1>Automations</h1><nav><a href="/admin">Activity log</a></nav>
${cfg.dryRun ? '<span class="badge warn">Dry run: nothing is sent</span>' : '<span class="badge ok">Live</span>'}</header>
<div id="app"><p class="muted">Loading…</p></div>
<script>${SCRIPT}</script></body></html>`;
}

const STYLE = `
*{box-sizing:border-box}body{font:14px/1.5 system-ui,-apple-system,sans-serif;margin:0;color:#1d1d1f;background:#f5f5f7}
header{display:flex;align-items:center;gap:16px;padding:14px 24px;background:#fff;border-bottom:1px solid #e3e3e3;position:sticky;top:0;z-index:2}
header h1{font-size:18px;margin:0}nav a{color:#0a66c2;text-decoration:none}
.badge{margin-left:auto;font-size:12px;padding:3px 10px;border-radius:99px}.badge.warn{background:#fde7e7;color:#b3261e}.badge.ok{background:#e3f6e8;color:#1b6e34}
#app{padding:20px 24px;max-width:1240px;margin:0 auto}
.muted{color:#6e6e73}.err{color:#b3261e}.small{font-size:12px}
button{font:inherit;border:1px solid #d2d2d7;background:#fff;border-radius:8px;padding:6px 12px;cursor:pointer}
button.primary{background:#0a66c2;border-color:#0a66c2;color:#fff}button.danger{color:#b3261e}
button:disabled{opacity:.5;cursor:default}
input[type=text],input[type=url],input[type=number],textarea,select{font:inherit;width:100%;border:1px solid #d2d2d7;border-radius:8px;padding:7px 9px;background:#fff}
textarea{min-height:84px;resize:vertical}
.list{display:grid;gap:10px}
.item{background:#fff;border:1px solid #e3e3e3;border-radius:12px;padding:12px 14px;display:flex;gap:12px;align-items:center}
.item .grow{flex:1;min-width:0}.item b{display:block}
.kw{display:inline-block;background:#eef3fb;color:#0a4b8f;border-radius:6px;padding:0 6px;margin:2px 4px 0 0;font-size:12px}
.off{opacity:.55}
.layout{display:grid;grid-template-columns:minmax(0,1fr) 340px;gap:20px;align-items:start}
@media(max-width:900px){.layout{grid-template-columns:1fr}}
.card{background:#fff;border:1px solid #e3e3e3;border-radius:12px;padding:16px;margin-bottom:14px}
.card h2{font-size:15px;margin:0 0 4px}.card h2 small{font-weight:400;color:#6e6e73}
.field{margin-top:10px}.field>label{display:block;font-weight:600;margin-bottom:4px}
.row{display:flex;gap:8px;align-items:center}.row>*{flex:1}
.opts label{display:block;margin:3px 0;font-weight:400}
.posts{display:grid;grid-template-columns:repeat(auto-fill,minmax(110px,1fr));gap:8px;margin-top:8px}
.post{border:2px solid transparent;border-radius:10px;overflow:hidden;background:#f2f2f2;cursor:pointer;font-size:11px;position:relative}
.post.sel{border-color:#0a66c2}.post img{width:100%;aspect-ratio:1;object-fit:cover;display:block}
.post .cap{padding:4px 6px;height:34px;overflow:hidden;color:#333}.post .tag{position:absolute;top:4px;left:4px;background:#000a;color:#fff;border-radius:4px;padding:0 4px}
.links .row{margin-top:6px}
.actions{display:flex;gap:8px;position:sticky;bottom:0;background:#f5f5f7;padding:12px 0}
.phone{position:sticky;top:76px;background:#fff;border:1px solid #e3e3e3;border-radius:24px;padding:14px;min-height:300px}
.phone h3{font-size:13px;margin:0 0 8px;color:#6e6e73;font-weight:600}
.bub{background:#efefef;border-radius:16px;padding:8px 11px;margin:6px 0;max-width:92%;white-space:pre-wrap;overflow-wrap:anywhere;font-size:13px}
.bub.me{background:#3797f0;color:#fff;margin-left:auto}
.bub .btn{display:block;text-align:center;background:#fff;color:#0a66c2;border-radius:10px;padding:6px;margin-top:6px;font-weight:600}
.note{font-size:11px;color:#8e8e93;text-align:center;margin:8px 0}
.pubc{font-size:12px;border-left:3px solid #ddd;padding-left:8px;margin:6px 0}
.tip{background:#fff8e6;border:1px solid #f3dfa8;border-radius:8px;padding:8px 10px;font-size:12px;margin-top:8px}
details summary{cursor:pointer;font-weight:600}
`;

// Runs in the browser. Builds every element with textContent so typed text is never parsed as HTML.
const SCRIPT = String.raw`
// location.origin drops any user:password@ from the address bar, which fetch() refuses.
const API = (p, o = {}) => fetch(location.origin + '/admin/api/' + p, { ...o, credentials: 'same-origin', headers: { 'X-Requested-With': 'dashboard', 'Content-Type': 'application/json' } });
const app = document.getElementById('app');
let file = null, media = null, mediaError = '', editing = null, form = null, dirty = false;

function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else if (k === 'value') el.value = v;
    else if (k === 'checked') el.checked = !!v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const k of kids.flat(Infinity)) if (k !== null && k !== undefined && k !== false) el.append(k instanceof Node ? k : String(k));
  return el;
}
const lines = (s) => s.split('\n').map((x) => x.trim()).filter(Boolean);
const words = (s) => s.split(',').map((x) => x.trim()).filter(Boolean);
const slug = (s) => (s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'automation').slice(0, 40);
function sample(t) { return t.replace(/\{(first_name|name|username)(?:\|([^}]*))?\}/g, (m, k) => k === 'username' ? '@sam.creates' : k === 'name' ? 'Sam Rivera' : 'Sam'); }

// --- flow <-> form ---------------------------------------------------------------
function toForm(f) {
  const s = f.steps || {}, t = f.triggers || {};
  const base = {
    id: f.id, name: f.name || f.id, enabled: f.enabled !== false,
    keywords: [...new Set([...(t.commentKeywords || []), ...(t.dmKeywords || [])])].join(', '),
    onComments: (t.commentKeywords || []).length > 0, onDms: (t.dmKeywords || []).length > 0,
    match: t.match || 'contains', mediaIds: t.mediaIds || [],
    publicOn: (f.publicReplies || []).length > 0, publicReplies: (f.publicReplies || []).join('\n'),
    fallback: f.fallbackPublicReply || '',
  };
  const o = s[f.start];
  if (!o) return null;
  const nextBtn = (o.buttons || []).length === 1 && o.buttons[0].next ? o.buttons[0] : null;
  if (f.start === 'opener' && nextBtn && nextBtn.next === 'deliver' && s.deliver && !o.quickReplies) {
    const d = s.deliver;
    if ((d.buttons || []).some((b) => !b.url) || d.quickReplies) return null;
    const fu = d.then && s[d.then.next];
    if (fu && (fu.buttons || fu.quickReplies || fu.then)) return null;
    if (Object.keys(s).some((k) => !['opener', 'deliver', d.then && d.then.next].includes(k))) return null;
    return { ...base, tapFirst: true, openerText: o.text, openerButton: nextBtn.title, deliverText: d.text,
      links: (d.buttons || []).map((b) => ({ title: b.title, url: b.url })),
      followOn: !!fu, followAfter: d.then ? d.then.after : '1h', followText: fu ? fu.text : '' };
  }
  if (Object.keys(s).length === 1 && !(o.buttons || []).some((b) => !b.url) && !o.quickReplies && !o.then) {
    return { ...base, tapFirst: false, openerText: '', openerButton: '', deliverText: o.text,
      links: (o.buttons || []).map((b) => ({ title: b.title, url: b.url })), followOn: false, followAfter: '1h', followText: '' };
  }
  return null;
}

function fromForm(fm) {
  const kws = words(fm.keywords);
  const links = fm.links.filter((l) => l.title.trim() || l.url.trim()).map((l) => ({ title: l.title.trim(), url: l.url.trim() }));
  const flow = { id: fm.id, name: fm.name.trim() || fm.id, enabled: fm.enabled,
    triggers: { commentKeywords: fm.onComments ? kws : [], dmKeywords: fm.onDms ? kws : [], match: fm.match, mediaIds: fm.mediaIds } };
  if (fm.publicOn) flow.publicReplies = lines(fm.publicReplies);
  if (fm.fallback.trim()) flow.fallbackPublicReply = fm.fallback.trim();
  if (fm.tapFirst) {
    const deliver = { text: fm.deliverText };
    if (links.length) deliver.buttons = links;
    flow.start = 'opener';
    flow.steps = { opener: { text: fm.openerText, buttons: [{ title: fm.openerButton.trim(), next: 'deliver' }] }, deliver };
    if (fm.followOn) { deliver.then = { after: fm.followAfter.trim(), next: 'followup' }; flow.steps.followup = { text: fm.followText }; }
  } else {
    flow.start = 'opener';
    flow.steps = { opener: { text: fm.deliverText } };
    if (links.length) flow.steps.opener.buttons = links;
  }
  return flow;
}

function blankForm() {
  const ids = new Set(file.flows.map((f) => f.id));
  let id = 'automation', n = 1; while (ids.has(id)) id = 'automation-' + (++n);
  return { id, isNew: true, name: '', enabled: true, keywords: '', onComments: true, onDms: true, match: 'word', mediaIds: [],
    publicOn: true, publicReplies: 'Sent you a DM 📩\nSent you a DM, check your inbox 📩\nSent you a DM 🙌', fallback: '',
    tapFirst: true,
    openerText: "Hey {username|there}! Thanks for commenting 😊\n\nTap the button below and I'll send it to you right away.\n\n(Automated reply. Send HUMAN to reach me.)",
    openerButton: 'Send me the link', deliverText: 'Here you go, {first_name|there}! Tap below 👇',
    links: [{ title: 'Open the link', url: 'https://' }], followOn: false, followAfter: '1h', followText: '' };
}

// --- data ------------------------------------------------------------------------
async function load() {
  const r = await API('flows');
  if (!r.ok) { app.replaceChildren(h('p', { class: 'err' }, 'Could not load automations (' + r.status + ').')); return; }
  file = await r.json();
  renderList();
}
async function loadMedia() {
  if (media || mediaError) return;
  const r = await API('media');
  if (r.ok) media = await r.json(); else mediaError = ((await r.json().catch(() => ({}))).error) || 'Could not load your posts.';
  if (form) renderEditor();
}
async function saveFile(next, okMsg) {
  const r = await API('flows', { method: 'PUT', body: JSON.stringify(next) });
  const body = await r.json().catch(() => ({ errors: ['Unexpected response (' + r.status + ')'] }));
  if (!r.ok) return body.errors || ['Save failed'];
  file = next; dirty = false; flash(okMsg); return [];
}
function flash(msg) { const el = h('div', { class: 'tip', style: 'position:fixed;right:20px;bottom:20px;background:#e3f6e8;border-color:#bfe5c9;z-index:9' }, msg); document.body.append(el); setTimeout(() => el.remove(), 2600); }

// --- list ------------------------------------------------------------------------
function renderList() {
  editing = null; form = null;
  const items = file.flows.map((f, i) => {
    const t = f.triggers || {}, custom = !toForm(f);
    const kws = [...new Set([...(t.commentKeywords || []), ...(t.dmKeywords || [])])];
    return h('div', { class: 'item' + (f.enabled === false ? ' off' : '') },
      h('div', { class: 'grow' },
        h('b', {}, f.name || f.id),
        h('div', {}, kws.map((k) => h('span', { class: 'kw' }, k))),
        h('div', { class: 'muted small' },
          [(t.commentKeywords || []).length ? 'comments' : '', (t.dmKeywords || []).length ? 'DMs' : ''].filter(Boolean).join(' + '),
          ' · ', (t.mediaIds || []).length ? (t.mediaIds.length + ' selected post(s)') : 'all posts',
          custom ? ' · custom (edit in flows.json)' : '')),
      h('label', { class: 'small' }, h('input', { type: 'checkbox', checked: f.enabled !== false, onchange: async (e) => {
        const next = structuredClone(file); next.flows[i].enabled = e.target.checked;
        const errs = await saveFile(next, e.target.checked ? 'Turned on' : 'Turned off');
        if (errs.length) { alert(errs.join('\n')); e.target.checked = !e.target.checked; } else renderList();
      } }), ' On'),
      custom ? null : h('button', { onclick: () => openEditor(i) }, 'Edit'),
      h('button', { class: 'danger', onclick: async () => {
        if (!confirm('Delete "' + (f.name || f.id) + '"? People who already got its first DM can still tap its button, but nothing new will start.')) return;
        const next = structuredClone(file); next.flows.splice(i, 1);
        const errs = await saveFile(next, 'Deleted'); if (errs.length) alert(errs.join('\n')); else renderList();
      } }, 'Delete'));
  });
  app.replaceChildren(
    h('div', { class: 'row', style: 'margin-bottom:14px' },
      h('p', { class: 'muted', style: 'flex:3;margin:0' }, 'Someone comments a keyword → they get a DM. Changes apply immediately, no deploy needed.'),
      h('div', { style: 'flex:0 0 auto' }, h('button', { class: 'primary', onclick: () => openEditor(-1) }, '+ New automation'))),
    items.length ? h('div', { class: 'list' }, items) : h('p', { class: 'muted' }, 'No automations yet.'),
    settingsCard());
}

function settingsCard() {
  const st = { stop: (file.stopKeywords || ['stop', 'unsubscribe']).join(', '), stopReply: file.stopReply || '', human: (file.humanKeywords || ['human', 'agent', 'talk to a person']).join(', '), humanReply: file.humanReply || '' };
  const msg = h('p', { class: 'err small' });
  return h('details', { class: 'card', style: 'margin-top:20px' }, h('summary', {}, 'Opt-out and "talk to a person" settings'),
    field('Words that stop automated messages', h('input', { type: 'text', value: st.stop, oninput: (e) => st.stop = e.target.value })),
    field('Reply when someone opts out', h('textarea', { oninput: (e) => st.stopReply = e.target.value }, st.stopReply)),
    field('Words that pause automation for 24 hours so you can reply yourself', h('input', { type: 'text', value: st.human, oninput: (e) => st.human = e.target.value })),
    field('Reply when someone asks for a person', h('textarea', { oninput: (e) => st.humanReply = e.target.value }, st.humanReply)),
    h('div', { class: 'row', style: 'margin-top:10px' }, h('div', {}, h('button', { class: 'primary', onclick: async () => {
      const next = { ...structuredClone(file), stopKeywords: words(st.stop), humanKeywords: words(st.human), stopReply: st.stopReply.trim() || undefined, humanReply: st.humanReply.trim() || undefined };
      const errs = await saveFile(next, 'Settings saved'); msg.textContent = errs.join(' · ');
    } }, 'Save settings')), msg));
}

// --- editor ----------------------------------------------------------------------
function field(label, input, hint) { return h('div', { class: 'field' }, h('label', {}, label), input, hint ? h('div', { class: 'muted small' }, hint) : null); }
function bind(key, type = 'text', attrs = {}) {
  const tag = type === 'textarea' ? 'textarea' : 'input';
  const el = h(tag, { ...(tag === 'input' ? { type } : {}), ...attrs, value: form[key], oninput: (e) => { form[key] = e.target.value; dirty = true; renderPreview(); } });
  if (tag === 'textarea') el.value = form[key];
  return el;
}
function check(key, label, rerender) {
  return h('label', {}, h('input', { type: 'checkbox', checked: form[key], onchange: (e) => { form[key] = e.target.checked; dirty = true; rerender ? renderEditor() : renderPreview(); } }), ' ', label);
}
function radio(key, value, label, rerender) {
  return h('label', {}, h('input', { type: 'radio', name: key, checked: form[key] === value, onchange: () => { form[key] = value; dirty = true; rerender ? renderEditor() : renderPreview(); } }), ' ', label);
}
function counter(key, max) { const n = (form[key] || '').length; return h('span', { class: n > max ? 'err small' : 'muted small' }, n + '/' + max); }

function openEditor(i) {
  editing = i;
  form = i < 0 ? blankForm() : toForm(file.flows[i]);
  form.isNew = i < 0;
  if (form.mediaIds.length) loadMedia();
  renderEditor();
}

let previewBox = null;
function renderEditor() {
  const errBox = h('div', { class: 'err' });
  const postsBox = h('div');
  if (form.mediaIds.length || form.scope === 'some') {
    form.scope = 'some';
    if (!media && !mediaError) { postsBox.append(h('p', { class: 'muted small' }, 'Loading your recent posts…')); loadMedia(); }
    else if (mediaError) postsBox.append(h('p', { class: 'err small' }, mediaError));
    else postsBox.append(h('div', { class: 'posts' }, media.map((m) => h('div', {
      class: 'post' + (form.mediaIds.includes(m.id) ? ' sel' : ''), title: m.caption || '',
      onclick: () => { form.mediaIds = form.mediaIds.includes(m.id) ? form.mediaIds.filter((x) => x !== m.id) : [...form.mediaIds, m.id]; dirty = true; renderEditor(); } },
      m.thumbnail ? h('img', { src: m.thumbnail, alt: '', loading: 'lazy', referrerpolicy: 'no-referrer' }) : h('div', { style: 'aspect-ratio:1' }),
      h('span', { class: 'tag' }, m.type || 'Post'), h('div', { class: 'cap' }, (m.caption || '').slice(0, 60))))));
  }

  const linksBox = h('div', { class: 'links' }, form.links.map((l, j) => h('div', { class: 'row' },
    h('input', { type: 'text', placeholder: 'Button label (max 20)', value: l.title, maxlength: 20, oninput: (e) => { l.title = e.target.value; dirty = true; renderPreview(); } }),
    h('input', { type: 'url', placeholder: 'https://…', value: l.url, style: 'flex:2', oninput: (e) => { l.url = e.target.value; dirty = true; renderPreview(); } }),
    h('div', { style: 'flex:0 0 auto' }, h('button', { onclick: () => { form.links.splice(j, 1); dirty = true; renderEditor(); } }, '✕')))),
    form.links.length < 3 ? h('button', { style: 'margin-top:6px', onclick: () => { form.links.push({ title: '', url: 'https://' }); dirty = true; renderEditor(); } }, '+ Add link button') : null);

  const left = h('div', {},
    h('div', { class: 'card' }, h('h2', {}, '1. Trigger'),
      field('Name', bind('name', 'text', { placeholder: 'e.g. Profile fix reel' }), 'Only you see this.'),
      field('Keywords', bind('keywords', 'text', { placeholder: 'e.g. BIO' }), 'Separate several with commas. Upper or lower case does not matter.'),
      h('div', { class: 'field opts' }, h('label', { style: 'font-weight:600' }, 'Start when someone…'), check('onComments', 'comments the keyword'), check('onDms', 'sends the keyword as a DM')),
      h('div', { class: 'field opts' }, h('label', { style: 'font-weight:600' }, 'Match'),
        radio('match', 'word', 'Whole word (recommended): "bio please" yes, "biology" no'),
        radio('match', 'contains', 'Anywhere in the text, even inside other words'),
        radio('match', 'exact', 'Only when the whole comment is the keyword')),
      h('div', { class: 'field opts' }, h('label', { style: 'font-weight:600' }, 'On which posts'),
        h('label', {}, h('input', { type: 'radio', name: 'scope', checked: form.scope !== 'some', onchange: () => { form.scope = 'all'; form.mediaIds = []; dirty = true; renderEditor(); } }), ' Any post or reel'),
        h('label', {}, h('input', { type: 'radio', name: 'scope', checked: form.scope === 'some', onchange: () => { form.scope = 'some'; dirty = true; renderEditor(); } }), ' Only the posts I pick'),
        postsBox)),

    h('div', { class: 'card' }, h('h2', {}, '2. Public reply ', h('small', {}, 'under their comment')),
      check('publicOn', 'Reply publicly', true),
      form.publicOn ? field('Replies, one per line', bind('publicReplies', 'textarea'), 'One is picked at random each time. Write 3 or more so the replies do not look like spam.') : null,
      field('If the DM cannot be sent', bind('fallback', 'text', { placeholder: 'e.g. Hey! Send us a DM with the word BIO and we\'ll share it there 🙌' }), 'Optional. Used for comments older than 7 days or people who block DMs.')),

    h('div', { class: 'card' }, h('h2', {}, '3. Private message ', h('small', {}, 'sent as a DM')),
      h('div', { class: 'field opts' },
        radio('tapFirst', true, 'Ask them to tap a button first, then send the links (recommended)', true),
        radio('tapFirst', false, 'Send the links straight away', true)),
      form.tapFirst ? [
        field(h('span', {}, 'First message ', counter('openerText', 640)), bind('openerText', 'textarea')),
        field(h('span', {}, 'Button label ', counter('openerButton', 20)), bind('openerButton', 'text', { maxlength: 20 }), 'e.g. "Send me the guide". The tap is what lets you send links, use their name and follow up.'),
      ] : h('div', { class: 'tip' }, 'Without the tap, Instagram allows only this one message: no follow-up, and the name is not known yet (use {username}).')),

    h('div', { class: 'card' }, h('h2', {}, form.tapFirst ? '4. After they tap: the links' : '4. The message with the links'),
      field(h('span', {}, 'Message ', counter('deliverText', 640)), bind('deliverText', 'textarea')),
      field('Link buttons (up to 3)', linksBox, 'One button usually gets the most clicks. Add more only for genuinely different choices.')),

    form.tapFirst ? h('div', { class: 'card' }, h('h2', {}, '5. Follow-up ', h('small', {}, 'optional')),
      check('followOn', 'Send one more message later', true),
      form.followOn ? [
        field('After', h('select', { onchange: (e) => { form.followAfter = e.target.value; dirty = true; renderPreview(); } },
          ['15m', '30m', '40m', '1h', '2h', '4h', '8h', '12h', '20h'].map((v) => h('option', { value: v, selected: form.followAfter === v }, v.replace('m', ' minutes').replace('h', ' hours').replace(/^1 hours/, '1 hour')))),
          'Must be within 24 hours of their tap (Instagram rule).'),
        field('Message', bind('followText', 'textarea', { placeholder: 'e.g. {first_name|Hey}, did the guide help? Reply if you have questions 😊' })),
      ] : null) : null,

    h('p', { class: 'muted small' }, 'In messages you can use {first_name|there}, {name} and {username|there}. The word after | is used when the name is unknown.'),
    errBox,
    h('div', { class: 'actions' },
      h('button', { class: 'primary', onclick: async () => {
        errBox.textContent = '';
        if (!words(form.keywords).length) { errBox.textContent = 'Add at least one keyword.'; return; }
        if (!form.onComments && !form.onDms) { errBox.textContent = 'Choose comments, DMs or both.'; return; }
        if (form.scope === 'some' && !form.mediaIds.length) { errBox.textContent = 'Pick at least one post, or choose "Any post or reel".'; return; }
        if (form.isNew) { const ids = new Set(file.flows.map((f) => f.id)); let id = slug(form.name || words(form.keywords)[0]), base = id, n = 1; while (ids.has(id)) id = base + '-' + (++n); form.id = id; }
        const next = structuredClone(file), flow = fromForm(form);
        if (editing < 0) next.flows.push(flow); else next.flows[editing] = flow;
        const errs = await saveFile(next, 'Saved. It is live now.');
        if (errs.length) errBox.replaceChildren(h('b', {}, 'Not saved:'), h('ul', {}, errs.map((e) => h('li', {}, e))));
        else renderList();
      } }, 'Save'),
      h('button', { onclick: () => { if (!dirty || confirm('Discard your changes?')) renderList(); } }, 'Cancel')));

  previewBox = h('div', { class: 'phone' });
  app.replaceChildren(h('p', {}, h('a', { href: '#', onclick: (e) => { e.preventDefault(); if (!dirty || confirm('Discard your changes?')) renderList(); } }, '← All automations')),
    h('div', { class: 'layout' }, left, previewBox));
  renderPreview();
}

function renderPreview() {
  if (!previewBox) return;
  const kw = words(form.keywords)[0] || 'keyword';
  const pub = lines(form.publicReplies)[0];
  const links = form.links.filter((l) => l.title.trim());
  const deliver = h('div', { class: 'bub' }, sample(form.deliverText || '…'), links.map((l) => h('span', { class: 'btn' }, l.title)));
  previewBox.replaceChildren(...[h('h3', {}, 'Preview'),
    h('div', { class: 'pubc' }, h('b', {}, '@sam.creates '), kw.toUpperCase()),
    form.publicOn && pub ? h('div', { class: 'pubc', style: 'margin-left:16px' }, h('b', {}, 'You '), pub) : null,
    h('div', { class: 'note' }, 'Direct message'),
    form.tapFirst ? [
      h('div', { class: 'bub' }, sample(form.openerText || '…'), h('span', { class: 'btn' }, form.openerButton || 'Button')),
      h('div', { class: 'bub me' }, form.openerButton || 'Button'),
      deliver,
      form.followOn ? [h('div', { class: 'note' }, form.followAfter + ' later'), h('div', { class: 'bub' }, sample(form.followText || '…'))] : null,
    ] : deliver,
    h('p', { class: 'muted small' }, 'Names shown here are examples.')].flat(Infinity).filter(Boolean));
}

window.addEventListener('beforeunload', (e) => { if (dirty) e.preventDefault(); });
load();
`;
