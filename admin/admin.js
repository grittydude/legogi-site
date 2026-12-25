import { FEATURES, compare, describeChanges, fileProblems, isVersion, noticeProblems, readFile, writeFile } from './rules.js';

const API = 'https://api.github.com/repos/grittydude/legogi-site/contents/app/notices.json';
const BRANCH = 'main';
const KEY = 'legogi-admin-key';
const EMPTY = { format: 1, latestVersion: null, requiredVersion: null, requiredReason: null, off: [], notices: [] };

const $ = id => document.getElementById(id);
const copy = x => JSON.parse(JSON.stringify(x));
// Always textContent, never HTML: the text here ends up in front of everybody.
function el(tag, props = {}, ...children) {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...children);
  return e;
}

let live = null;   // What users have now.
let draft = null;  // What this page will publish.
let sha = null;    // The version of the file the draft started from.
let editing = null;

function say(text, bad = false) {
  $('status').textContent = text;
  $('status').classList.toggle('bad', bad);
  $('status').hidden = !text;
  if (text) $('status').scrollIntoView({ block: 'nearest' });
}

// ---------- GitHub ----------

class ApiError extends Error {
  constructor(status) { super(`GitHub answered ${status}`); this.status = status; }
}

async function github(token, options = {}) {
  const get = !options.method;
  const response = await fetch(get ? `${API}?ref=${BRANCH}` : API, {
    cache: 'no-store',
    ...options,
    headers: { Accept: 'application/vnd.github+json', Authorization: `Bearer ${token}`, 'X-GitHub-Api-Version': '2022-11-28' },
  });
  if (!response.ok) throw new ApiError(response.status);
  return response.json();
}

const decode = b64 => new TextDecoder().decode(Uint8Array.from(atob(b64.replace(/\s/g, '')), c => c.charCodeAt(0)));
const encode = text => btoa(Array.from(new TextEncoder().encode(text), b => String.fromCharCode(b)).join(''));

function explain(e) {
  if (e.status === 401) return 'That key was refused. It may have expired or been copied wrongly.';
  if (e.status === 403) return 'That key isn’t allowed to do this. It needs Contents set to Read and write.';
  if (e.status === 404) return 'The notices file wasn’t found. Check that the key covers legogi-site, and that the file is on main.';
  if (e.status === 409 || e.status === 422) return 'Someone changed the file since you opened it. Nothing was published. Copy your text, then reload this page.';
  return 'Couldn’t reach GitHub. Check your connection and try again.';
}

// ---------- Signing in ----------

async function signIn(token) {
  say('Loading…');
  try {
    const file = await github(token);
    try {
      live = readFile(decode(file.content));
      say('');
    } catch {
      live = copy(EMPTY);
      say('The published file is damaged, so the app is using its last good copy. Publishing here replaces the damaged file.', true);
    }
    sha = file.sha;
    draft = copy(live);
    sessionStorage.setItem(KEY, token);
    $('token').value = '';
    $('signin').hidden = true;
    for (const id of ['editor', 'publishbar', 'signout']) $(id).hidden = false;
    fill();
  } catch (e) {
    if (e.status === 401) sessionStorage.removeItem(KEY);
    $('signin').hidden = false;
    say(explain(e), true);
  }
}

$('signin').addEventListener('submit', e => { e.preventDefault(); signIn($('token').value.trim()); });
$('signout').addEventListener('click', () => {
  if (dirty() && !confirm('Leave without publishing your changes?')) return;
  sessionStorage.removeItem(KEY);
  draft = live = null;
  location.reload();
});
addEventListener('beforeunload', e => { if (dirty()) e.preventDefault(); });

// ---------- The page ----------

const dirty = () => live !== null && describeChanges(live, draft).length > 0;

function changed() {
  const changes = describeChanges(live, draft);
  $('changes').textContent = changes.length === 0 ? 'No changes' : changes.length === 1 ? '1 change' : `${changes.length} changes`;
  $('publish').disabled = $('undo').hidden = changes.length === 0;
}

function fill() {
  $('latest').value = draft.latestVersion ?? '';
  $('require').checked = draft.requiredVersion != null;
  $('requirebox').hidden = draft.requiredVersion == null;
  $('required').value = draft.requiredVersion ?? '';
  $('reason').value = draft.requiredReason ?? '';
  showFeatures();
  showNotices();
  changed();
}

const today = () => { const d = new Date(); return new Date(d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); };
const day = d => new Date(d + 'T12:00:00').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });

function when(n) {
  const isLive = live.notices.some(x => JSON.stringify(x) === JSON.stringify(n));
  if (n.until && n.until < today()) return `Ended ${day(n.until)}`;
  if (!isLive) return 'Not published yet';
  if (n.from && n.from > today()) return `Starts ${day(n.from)}`;
  return n.until ? `Showing until ${day(n.until)}` : 'Showing now';
}

function showNotices() {
  const list = $('notices');
  list.replaceChildren(...draft.notices.map(n => {
    const state = when(n);
    const versions = n.minVersion || n.maxVersion ? ` · Versions ${n.minVersion ?? 'any'} to ${n.maxVersion ?? 'any'}` : '';
    return el('li', { className: 'item' },
      el('div', {},
        el('h3', { textContent: n.title ?? 'Untitled' }),
        el('p', { textContent: n.body ?? '' }),
        el('p', {}, el('span', { className: state.startsWith('Showing') ? 'live' : '', textContent: state }),
          `${n.kind === 'problem' ? ' · Known problem' : ''}${versions}`)),
      el('div', { className: 'buttons' },
        el('button', { type: 'button', textContent: 'Edit', ariaLabel: `Edit ${n.title}`, onclick: () => openNotice(n) }),
        el('button', { type: 'button', textContent: 'Delete', ariaLabel: `Delete ${n.title}`, onclick: () => {
          draft.notices = draft.notices.filter(x => x !== n);
          showNotices(); changed();
        } })));
  }));
  if (!draft.notices.length) list.append(el('li', { className: 'muted', textContent: 'Nothing is being announced.' }));
}

function showFeatures() {
  $('features').replaceChildren(...Object.entries(FEATURES).map(([id, name]) => {
    const off = () => draft.off.find(o => o.feature === id);
    const box = el('div', { hidden: !off() });
    const text = el('textarea', { id: `m-${id}`, rows: 2, maxLength: 300, value: off()?.message ?? '' });
    text.addEventListener('input', () => { off().message = text.value.trim(); changed(); });
    const max = el('input', { id: `v-${id}`, className: 'short', placeholder: '1.0.1', value: off()?.maxVersion ?? '' });
    max.addEventListener('input', () => {
      if (max.value.trim()) off().maxVersion = max.value.trim(); else delete off().maxVersion;
      changed();
    });
    box.append(
      el('label', { htmlFor: text.id, textContent: 'Message people see' }), text,
      el('label', { htmlFor: max.id, textContent: 'Only up to version (optional)' }), max,
      el('p', { className: 'hint', textContent: 'Fill this in if a newer version has the fix. Leave it empty to switch it off for everyone.' }));
    const check = el('input', { type: 'checkbox', checked: !off() });
    const state = el('span', { textContent: `${name}: ${off() ? 'off' : 'on'}` });
    check.addEventListener('change', () => {
      if (check.checked) draft.off = draft.off.filter(o => o.feature !== id);
      else draft.off.push({ feature: id, message: text.value.trim(), ...(max.value.trim() && { maxVersion: max.value.trim() }) });
      box.hidden = check.checked;
      state.textContent = `${name}: ${check.checked ? 'on' : 'off'}`;
      if (!check.checked) text.focus();
      changed();
    });
    return el('div', {}, el('label', { className: 'check' }, check, state), box);
  }));
}

$('latest').addEventListener('input', e => { draft.latestVersion = e.target.value.trim() || null; changed(); });
function readRequired() {
  const on = $('require').checked;
  $('requirebox').hidden = !on;
  draft.requiredVersion = on ? $('required').value.trim() : null;
  draft.requiredReason = on ? $('reason').value.trim() || null : null;
  changed();
}
for (const id of ['require', 'required', 'reason']) $(id).addEventListener('input', readRequired);
$('undo').addEventListener('click', () => { draft = copy(live); say(''); fill(); });

// ---------- One announcement ----------

const BUTTON_TEXT = { email: 'Email us', play: 'Update', page: 'Read more' };

function openNotice(n) {
  editing = n;
  $('nd-title').textContent = n ? 'Edit announcement' : 'New announcement';
  $('n-title').value = n?.title ?? '';
  $('n-body').value = n?.body ?? '';
  $('n-kind').value = n?.kind ?? 'news';
  const to = n?.button?.to ?? '';
  const page = to.startsWith('/');
  $('n-to').value = page ? 'page' : to;
  $('n-page').value = page ? to : '';
  $('n-label').value = n?.button?.label ?? '';
  $('n-from').value = n?.from ?? '';
  $('n-until').value = n?.until ?? '';
  $('n-min').value = n?.minVersion ?? '';
  $('n-max').value = n?.maxVersion ?? '';
  $('n-limits').open = Boolean(n?.from || n?.until || n?.minVersion || n?.maxVersion);
  $('n-again').checked = false;
  $('n-againbox').hidden = !live.notices.some(x => x.id === n?.id);
  $('n-errors').replaceChildren();
  preview();
  $('noticedialog').showModal();
}

function newId() {
  const random = Array.from(crypto.getRandomValues(new Uint8Array(4)), b => b.toString(16).padStart(2, '0')).join('');
  return `${today()}-${random}`;
}

function readNotice() {
  const value = id => $(id).value.trim();
  const n = { id: editing && !$('n-again').checked ? editing.id : newId(), title: value('n-title'), body: value('n-body') };
  if (value('n-kind') !== 'news') n.kind = value('n-kind');
  const to = value('n-to');
  if (to) n.button = { label: value('n-label'), to: to === 'page' ? value('n-page') : to };
  for (const [key, id] of [['minVersion', 'n-min'], ['maxVersion', 'n-max'], ['from', 'n-from'], ['until', 'n-until']]) if (value(id)) n[key] = value(id);
  return n;
}

function preview() {
  const n = readNotice();
  $('n-pagebox').hidden = $('n-to').value !== 'page';
  $('n-labelbox').hidden = !$('n-to').value;
  $('preview').replaceChildren(
    el('strong', { textContent: n.title || 'Title' }),
    el('p', { textContent: n.body || 'Message' }),
    ...(n.button ? [el('p', { className: 'go', textContent: `${n.button.label || 'Button'} →` })] : []));
}

$('n-to').addEventListener('change', () => {
  const texts = Object.values(BUTTON_TEXT);
  if (!$('n-label').value || texts.includes($('n-label').value)) $('n-label').value = BUTTON_TEXT[$('n-to').value] ?? '';
});
$('noticeform').addEventListener('input', preview);
$('noticeform').addEventListener('change', preview);
$('noticeform').addEventListener('submit', e => {
  e.preventDefault();
  const n = readNotice(), problems = noticeProblems(n);
  $('n-errors').replaceChildren(...problems.map(p => el('li', { textContent: p })));
  if (problems.length) return;
  if (editing) draft.notices = draft.notices.map(x => (x === editing ? n : x));
  else draft.notices.unshift(n);
  $('noticedialog').close();
  showNotices();
  changed();
});
$('n-cancel').addEventListener('click', () => $('noticedialog').close());
$('add').addEventListener('click', () => openNotice(null));

// ---------- Publishing ----------

$('publish').addEventListener('click', () => {
  const problems = fileProblems(draft);
  if (problems.length) return say(problems.join(' '), true);
  // An old version left in place would hide a version that is out already.
  if (isVersion(live.latestVersion) && isVersion(draft.latestVersion) && compare(draft.latestVersion, live.latestVersion) < 0 &&
      !confirm('The newest version is lower than the one published now. Is that right?')) return;
  say('');
  $('c-list').replaceChildren(...describeChanges(live, draft).map(c => el('li', { textContent: c, className: c.startsWith('BLOCK') ? 'warn' : '' })));
  $('confirm').showModal();
});
$('c-cancel').addEventListener('click', () => $('confirm').close());
$('c-go').addEventListener('click', async () => {
  $('c-go').disabled = true;
  const published = copy(draft);
  try {
    const result = await github(sessionStorage.getItem(KEY), {
      method: 'PUT',
      body: JSON.stringify({
        message: `notices: ${describeChanges(live, published).join('; ')}`.slice(0, 200),
        content: encode(writeFile(published)), sha, branch: BRANCH,
      }),
    });
    sha = result.content.sha;
    live = published;
    fill();
    say('Published. The site updates in a few minutes, and people see it within about a day.');
  } catch (e) {
    say(explain(e), true);
  } finally {
    $('c-go').disabled = false;
    $('confirm').close();
  }
});

const saved = sessionStorage.getItem(KEY);
if (saved) signIn(saved); else $('signin').hidden = false;
