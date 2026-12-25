// The same rules the app applies (lib/features/notices/domain/notices.dart in
// the app repo). Keep both in step: what this page accepts, the app must show.
export const FEATURES = { voice: 'Voice entry', receipts: 'Shared receipts', csvImport: 'CSV import' };
export const MAX_NOTICES = 20;

const VERSION = /^\d{1,6}(\.\d{1,6}){2}$/;
const PAGE = /^\/(?:[\w-]+\/)*(?:[\w-]+(?:\.html)?)?$/;

export const isVersion = v => typeof v === 'string' && VERSION.test(v);
export const isPage = p => typeof p === 'string' && PAGE.test(p);
export const isDay = d => {
  if (typeof d !== 'string' || !/^\d{4}-\d\d-\d\d$/.test(d)) return false;
  const t = new Date(d + 'T00:00:00Z');
  return !isNaN(t) && t.toISOString().startsWith(d);
};
export function compare(a, b) {
  const x = a.split('.').map(Number), y = b.split('.').map(Number);
  return x[0] - y[0] || x[1] - y[1] || x[2] - y[2];
}

const isText = (v, max) => typeof v === 'string' && v.trim() !== '' && v.length <= max;

function limits(o) {
  const e = [];
  for (const k of ['minVersion', 'maxVersion']) if (o[k] != null && !isVersion(o[k])) e.push('Versions must look like 1.0.1.');
  for (const k of ['from', 'until']) if (o[k] != null && !isDay(o[k])) e.push('Choose real dates.');
  if (!e.length && o.minVersion && o.maxVersion && compare(o.minVersion, o.maxVersion) > 0) e.push('The oldest version is newer than the newest one.');
  if (!e.length && o.from && o.until && o.from > o.until) e.push('The last day is before the first day.');
  return [...new Set(e)];
}

export function noticeProblems(n) {
  const e = [];
  if (!isText(n.id, 60)) e.push('This announcement has no ID.');
  if (!isText(n.title, 80)) e.push('Add a title of up to 80 characters.');
  if (!isText(n.body, 400)) e.push('Add a message of up to 400 characters.');
  if (!['news', 'problem'].includes(n.kind ?? 'news')) e.push('Choose News or Known problem.');
  if (n.button != null) {
    if (!isText(n.button.label, 24)) e.push('Add button text of up to 24 characters.');
    if (!['play', 'email'].includes(n.button.to) && !isPage(n.button.to)) e.push('The page must be on our site and look like /privacy/.');
  }
  return [...e, ...limits(n)];
}

export function fileProblems(f) {
  const e = [];
  if (f.latestVersion != null && !isVersion(f.latestVersion)) e.push('Newest version must look like 1.0.1.');
  if (f.requiredVersion != null) {
    if (!isVersion(f.requiredVersion)) e.push('Oldest allowed version must look like 1.0.1.');
    else if (!isVersion(f.latestVersion) || compare(f.requiredVersion, f.latestVersion) > 0) e.push('You can’t require a version newer than the newest one on Google Play.');
  }
  if (f.requiredReason != null && !isText(f.requiredReason, 300)) e.push('The reason must be up to 300 characters.');
  for (const o of f.off) {
    if (!Object.hasOwn(FEATURES, o.feature)) e.push(`Unknown feature: ${o.feature}.`);
    else {
      if (!isText(o.message, 300)) e.push(`${FEATURES[o.feature]}: write a message of up to 300 characters.`);
      e.push(...limits(o).map(x => `${FEATURES[o.feature]}: ${x}`));
    }
  }
  if (f.notices.length > MAX_NOTICES) e.push(`Keep to ${MAX_NOTICES} announcements. Delete some old ones.`);
  if (new Set(f.notices.map(n => n.id)).size !== f.notices.length) e.push('Two announcements have the same ID.');
  for (const n of f.notices) e.push(...noticeProblems(n).map(x => `“${n.title || 'Untitled'}”: ${x}`));
  return e;
}

/** Reads the file, or throws when it isn't one this page can edit safely. */
export function readFile(text) {
  const f = JSON.parse(text);
  if (f?.format !== 1) throw new Error('Unknown format');
  const list = v => (Array.isArray(v) ? v.filter(x => x && typeof x === 'object') : []);
  return {
    format: 1,
    latestVersion: f.latestVersion ?? null,
    requiredVersion: f.requiredVersion ?? null,
    requiredReason: f.requiredReason ?? null,
    off: list(f.off),
    notices: list(f.notices),
  };
}

export const writeFile = f => JSON.stringify(f, null, 2) + '\n';

/** What changed, in words, for the person to confirm. */
export function describeChanges(a, b) {
  const out = [], same = (x, y) => JSON.stringify(x) === JSON.stringify(y);
  const old = new Map(a.notices.map(n => [n.id, n])), now = new Set(b.notices.map(n => n.id));
  for (const n of b.notices) {
    if (!old.has(n.id)) out.push(`Add “${n.title}”`);
    else if (!same(old.get(n.id), n)) out.push(`Change “${n.title}”`);
  }
  for (const n of a.notices) if (!now.has(n.id)) out.push(`Remove “${n.title}”`);
  for (const [id, name] of Object.entries(FEATURES)) {
    const x = a.off.filter(o => o.feature === id), y = b.off.filter(o => o.feature === id);
    if (same(x, y)) continue;
    out.push(!y.length ? `Switch ${name} back on` : !x.length ? `Switch off ${name}` : `Change the message for ${name}`);
  }
  if (a.latestVersion !== b.latestVersion) out.push(b.latestVersion ? `Newest version is ${b.latestVersion}: older ones are told to update` : 'Stop announcing new versions');
  if (a.requiredVersion !== b.requiredVersion) out.push(b.requiredVersion ? `BLOCK the app for versions older than ${b.requiredVersion}` : 'Stop requiring an update');
  if (b.requiredVersion && a.requiredVersion && a.requiredReason !== b.requiredReason) out.push('Change the reason for the required update');
  return out;
}
