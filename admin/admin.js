import { FEATURES, compare, day, describeChanges, fileProblems, isKnown, isVersion, noticeProblems, offState, reach, readFile, writeFile } from './rules.js';

const REPO = 'https://api.github.com/repos/grittydude/legogi-site';
const API = `${REPO}/contents/app/notices.json`;
const BRANCH = 'main';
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
let damaged = false; // The published file can't be read, so it has to be replaced.
let editing = null;
// Only ever in memory: browsers bring session storage back when a closed tab is
// reopened, and share it with every page on this address.
let key = null;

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

async function github(token, url, options = {}) {
  const response = await fetch(url, {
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
  if (e.status === 422) return 'GitHub didn’t accept this change. Nothing was published, and your changes are still here.';
  if (e.status === 409) return 'Someone changed the file since you opened it. Nothing was published. Copy your text, then reload this page.';
  return 'Couldn’t reach GitHub. Check your connection and try again.';
}

// ---------- Signing in ----------

async function signIn(token) {
  say('Loading…');
  try {
    const [file, repo] = await Promise.all([github(token, `${API}?ref=${BRANCH}`), github(token, REPO)]);
    // Anyone can read this file. GitHub may not say that a key is read-only
    // until it's used, so a refusal when publishing asks for another one.
    if (repo.permissions?.push === false) throw new ApiError(403);
    key = token;
    $('token').value = '';
    $('signin').hidden = true;
    if (draft) return say('Your changes are still here. Press Publish to try again.');
    try {
      live = readFile(decode(file.content));
      say('');
    } catch {
      live = copy(EMPTY);
      damaged = true;
      say('The published file is damaged, so the app is using its last good copy. Publishing replaces it with what you see here.', true);
    }
    sha = file.sha;
    draft = copy(live);
    for (const id of ['editor', 'publishbar', 'signout']) $(id).hidden = false;
    fill();
  } catch (e) {
    askForKey(explain(e));
  }
}

/** Shows the sign-in form. Unpublished changes stay as they are. */
function askForKey(why) {
  key = null;
  $('signin').hidden = false;
  say(why, true);
  $('token').focus();
}

$('signin').addEventListener('submit', e => { e.preventDefault(); signIn($('token').value.trim()); });
$('signout').addEventListener('click', () => {
  if (dirty() && !confirm('Leave without publishing your changes?')) return;
  key = draft = live = null;
  location.reload();
});
addEventListener('beforeunload', e => { if (dirty()) e.preventDefault(); });
// The Back button can bring a page back with its memory intact.
addEventListener('pagehide', () => { key = null; });

// ---------- The page ----------

const dirty = () => live !== null && describeChanges(live, draft).length > 0;

const changes = () => [...(damaged ? ['Replace the damaged file. Only what this page shows will apply'] : []), ...describeChanges(live, draft)];

function changed() {
  const count = changes().length;
  $('changes').textContent = count === 0 ? 'No changes' : count === 1 ? '1 change' : `${count} changes`;
  $('publish').disabled = count === 0;
  $('undo').hidden = !dirty();
}

function fill() {
  taken = new Map();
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

// Switch-offs taken out by ticking a feature on, so that unticking it brings
// them back with their messages and limits.
let taken = new Map();

function showFeatures() {
  const unknown = draft.off.filter(o => !isKnown(o));
  $('features').replaceChildren(
    ...Object.entries(FEATURES).map(([id, name]) => featureRow(id, name)),
    ...unknown.map(o => el('div', {},
      el('p', { textContent: `This page doesn’t know the feature “${o.feature}”. Its switch-off is kept as it is.` }),
      removeOff(o))));
}

const removeOff = o => el('button', { type: 'button', textContent: 'Remove', ariaLabel: `Remove the switch-off for ${o.feature}`, onclick: () => {
  draft.off = draft.off.filter(x => x !== o);
  showFeatures(); changed();
} });

function featureRow(id, name) {
  const entries = draft.off.filter(o => o.feature === id);
  const inForce = o => ['now', 'later'].includes(offState(o, today()));
  const title = el('span');
  const notes = new Map(entries.map(o => [o, el('p', { className: 'hint' })]));

  function describe() {
    const now = entries.filter(o => offState(o, today()) === 'now'), later = entries.filter(o => offState(o, today()) === 'later');
    title.textContent = `${name}: ` + (now.length ? `off for ${now.map(reach).join(' and ')}`
      : later.length ? `on now, off for ${later.map(reach).join(' and ')}` : 'on');
    for (const [o, note] of notes) {
      note.textContent = {
        broken: 'The app ignores this one: its versions or dates can’t be used. Correct or remove it.',
        ended: `Ended ${day(o.until)}. The feature is back on for these people.`,
        later: `Starts ${day(o.from)}.`,
        now: o.message ? `Off for ${reach(o)}.` : 'Write a message to switch it off.',
      }[offState(o, today())];
    }
  }

  const check = el('input', { id: `on-${id}`, type: 'checkbox', checked: !entries.some(inForce) });
  check.addEventListener('change', () => {
    if (check.checked) {
      taken.set(id, entries.filter(o => offState(o, today()) !== 'ended'));
      draft.off = draft.off.filter(o => !taken.get(id).includes(o));
    } else {
      draft.off.push(...(taken.get(id) ?? [{ feature: id, message: '' }]));
      taken.delete(id);
    }
    showFeatures(); changed();
    // The row was drawn again: go back to where the person was.
    const again = $(`on-${id}`);
    (check.checked ? again : again.closest('div').querySelector('textarea')).focus();
  });

  const boxes = entries.map((o, i) => {
    const key = i ? `${id}-${i}` : id;
    const text = el('textarea', { id: `m-${key}`, rows: 2, maxLength: 300, value: o.message ?? '' });
    text.addEventListener('input', () => { o.message = text.value.trim(); describe(); changed(); });
    const max = el('input', { id: `v-${key}`, className: 'short', placeholder: '1.0.1', value: o.maxVersion ?? '' });
    max.addEventListener('input', () => {
      if (max.value.trim()) o.maxVersion = max.value.trim(); else delete o.maxVersion;
      describe(); changed();
    });
    return el('div', {}, notes.get(o),
      el('label', { htmlFor: text.id, textContent: 'Message people see' }), text,
      el('label', { htmlFor: max.id, textContent: 'Only up to version (optional)' }), max,
      el('p', { className: 'hint', textContent: 'Fill this in if a newer version has the fix.' }),
      ...(entries.length > 1 || !inForce(o) ? [removeOff(o)] : []));
  });
  describe();
  return el('div', {}, el('label', { className: 'check' }, check, title), ...boxes);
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
  // A half-typed date reads as empty, which would mean "no limit".
  for (const [id, name] of [['n-from', 'first day'], ['n-until', 'last day']]) {
    if ($(id).validity.badInput) { problems.push(`Finish the ${name}, or clear it.`); $('n-limits').open = true; }
  }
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
  if (!key) return askForKey('Enter your key again to publish. Your changes are still here.');
  const problems = fileProblems(draft);
  if (problems.length) return say(problems.join(' '), true);
  // An old version left in place would hide a version that is out already.
  if (isVersion(live.latestVersion) && isVersion(draft.latestVersion) && compare(draft.latestVersion, live.latestVersion) < 0 &&
      !confirm('The newest version is lower than the one published now. Is that right?')) return;
  say('');
  $('c-list').replaceChildren(...changes().map(c => el('li', { textContent: c, className: c.startsWith('BLOCK') ? 'warn' : '' })));
  $('confirm').showModal();
});
$('c-cancel').addEventListener('click', () => $('confirm').close());
// Once it's sent it can't be called back, so the dialog stays until the answer.
let publishing = false;
$('confirm').addEventListener('cancel', e => { if (publishing) e.preventDefault(); });
// Browsers without closedBy let a second Esc or Back through.
$('confirm').addEventListener('close', () => { if (publishing) $('confirm').showModal(); });
function setPublishing(on) {
  publishing = on;
  $('confirm').setAttribute('closedby', on ? 'none' : 'closerequest');
  $('c-go').disabled = $('c-cancel').disabled = on;
  $('c-go').textContent = on ? 'Publishing…' : 'Publish';
}

$('c-go').addEventListener('click', async () => {
  setPublishing(true);
  const published = copy(draft);
  try {
    const result = await github(key, API, {
      method: 'PUT',
      body: JSON.stringify({
        // By whole characters: half an emoji isn't valid text.
        message: Array.from(`notices: ${changes().join('; ')}`).slice(0, 200).join(''),
        content: encode(writeFile(published)), sha, branch: BRANCH,
      }),
    });
    sha = result.content.sha;
    live = published;
    damaged = false;
    fill();
    say('Published. The site updates in a few minutes, and people see it within about a day.');
  } catch (e) {
    if ([401, 403, 404].includes(e.status)) askForKey(`${explain(e)} Nothing was published, and your changes are still here.`);
    else say(explain(e), true);
  } finally {
    setPublishing(false);
    $('confirm').close();
  }
});

$('signin').hidden = false;
