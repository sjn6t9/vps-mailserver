// Everything that talks to a mail server: IMAP for reading, SMTP for sending.
import dns from 'node:dns/promises';
import net from 'node:net';
import crypto from 'node:crypto';
import { ImapFlow } from 'imapflow';
import { simpleParser } from 'mailparser';
import nodemailer from 'nodemailer';
import MailComposer from 'nodemailer/lib/mail-composer/index.js';
import { getUpload } from './store.js';

const LOCAL = {
  imap: process.env.IMAP_HOST || 'stalwart', imapPort: +process.env.IMAP_PORT || 993,
  smtp: process.env.SMTP_HOST || 'stalwart', smtpPort: +process.env.SMTP_PORT || 465,
};
export const PROVIDERS = {
  hostinger: { imap: 'imap.hostinger.com', smtp: 'smtp.hostinger.com' },
  gmail: { imap: 'imap.gmail.com', smtp: 'smtp.gmail.com' },
  outlook: { imap: 'outlook.office365.com', smtp: 'smtp.office365.com' },
  icloud: { imap: 'imap.mail.me.com', smtp: 'smtp.mail.me.com' },
  yahoo: { imap: 'imap.mail.yahoo.com', smtp: 'smtp.mail.yahoo.com' },
};
// Finds where a mailbox lives from its domain's public mail records.
export async function detect(email) {
  const domain = email.split('@')[1]; let mx = [];
  try { mx = (await dns.resolveMx(domain)).sort((a, b) => a.priority - b.priority).map((x) => x.exchange.toLowerCase()); } catch { return ''; }
  if (mx.some((h) => /(^|\.)hostinger\.com$/.test(h))) return 'hostinger';
  if (mx.some((h) => /(^|\.)google(mail)?\.com$/.test(h))) return 'gmail';
  if (mx.some((h) => /(^|\.)icloud\.com$/.test(h))) return 'icloud';
  if (mx.some((h) => /\.outlook\.com$/.test(h))) return 'outlook';
  if (mx.some((h) => /\.yahoodns\.net$/.test(h))) return 'yahoo';
  const own = (process.env.OWN_MX || 'mail.mamandmam.bd').split(','); return mx.some((h) => own.includes(h)) ? 'own' : '';
}
const PAGE = 40;
const friendly = (message, status = 400) => Object.assign(new Error(message), { friendly: true, status });

// Another mail server must be a public address, never something inside this VPS.
const blocked = new net.BlockList();
for (const [a, n] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['224.0.0.0', 3]]) blocked.addSubnet(a, n);
async function publicIp(host) {
  let ips; try { ips = await dns.resolve4(host); } catch { throw friendly(`Could not find the server ${host}`); }
  const ip = ips.find((x) => !blocked.check(x)); if (!ip) throw friendly(`${host} is not a public mail server`);
  return ip;
}
async function imapOptions(acc, password) {
  const base = { auth: { user: acc.user || acc.email, pass: password }, logger: false, emitLogs: false, connectionTimeout: 15e3, greetingTimeout: 10e3, socketTimeout: 120e3 };
  return acc.host
    ? { ...base, host: await publicIp(acc.host), port: 993, secure: true, servername: acc.host }
    // The mail server is on this same machine, over a private network, so its certificate name is not checked.
    : { ...base, host: LOCAL.imap, port: LOCAL.imapPort, secure: true, tls: { rejectUnauthorized: false } };
}
async function smtpTransport(acc, password) {
  const auth = { user: acc.smtpUser || acc.email, pass: password };
  if (!acc.host) return nodemailer.createTransport({ host: LOCAL.smtp, port: LOCAL.smtpPort, secure: true, auth, tls: { rejectUnauthorized: false } });
  const starttls = [PROVIDERS.outlook.smtp, PROVIDERS.icloud.smtp].includes(acc.smtp);
  return nodemailer.createTransport({ host: await publicIp(acc.smtp), port: starttls ? 587 : 465, secure: !starttls, requireTLS: starttls, auth, tls: { servername: acc.smtp } });
}
const APPLE = /@(icloud|me|mac)\.com$/;
// These companies do not take the usual password here, only an app password made for one app.
export function prepare(provider, acc, password, icloud) {
  let p = password;
  if (['gmail', 'yahoo', 'icloud'].includes(provider)) p = p.replace(/\s+/g, '');
  if (provider === 'gmail' && !/^[a-z]{16}$/i.test(p)) throw friendly('That is not a Google app password. It has 16 letters, and your usual Gmail password does not work here. Follow the steps above to make one.');
  if (provider === 'icloud') {
    p = p.replace(/-/g, '').toLowerCase(); if (!/^[a-z]{16}$/.test(p)) throw friendly('That is not an Apple app-specific password. It looks like abcd-efgh-ijkl-mnop, and your usual Apple password does not work here. Follow the steps above to make one.');
    p = p.match(/.{4}/g).join('-');
    const full = APPLE.test(acc.email) ? acc.email : String(icloud || '').trim().toLowerCase();
    if (!APPLE.test(full)) throw friendly('Enter your iCloud address too, the one that ends in @icloud.com, @me.com or @mac.com');
    acc.smtpUser = full; acc.user = full.split('@')[0];
  }
  return p;
}
export const providerOf = (acc) => Object.keys(PROVIDERS).find((k) => PROVIDERS[k].imap === acc.host) || (acc.host ? 'custom' : 'own');
export function refusal(acc, e) {
  const said = `${e.responseText || ''} ${e.message || ''}`; const p = providerOf(acc);
  if (p === 'gmail') return /imap/i.test(said) && /(disabled|not enabled)/i.test(said) ? 'IMAP is switched off in this Gmail account. Turn it on in Gmail under Settings, Forwarding and POP/IMAP.' : 'Google refused this app password. Check that it was made in this same Google account, or make a new one.';
  if (p === 'icloud') return 'Apple refused this. Check the iCloud address, that iCloud Mail is on, and that the app-specific password is new.';
  if (p === 'yahoo') return 'Yahoo refused this. It needs an app password, not your usual one. Follow the steps above to make one.';
  if (p === 'outlook') return 'Microsoft no longer lets other apps sign in with a password.';
  if (p === 'hostinger') return 'Wrong email or password. This is the mailbox password from Hostinger, not your Hostinger account password.';
  return 'Wrong email or password';
}
export async function verify(acc, password) {
  // Apple usually wants only the name before the @, and sometimes the whole address.
  if (acc.smtpUser && acc.user !== acc.smtpUser) {
    try { return await once(acc, password); } catch (e) { if (!e.authenticationFailed) throw e; acc.user = acc.smtpUser; }
  }
  return once(acc, password);
}
async function once(acc, password) {
  const c = new ImapFlow({ ...(await imapOptions(acc, password)), verifyOnly: true }); c.on('error', () => {});
  await c.connect();
}

// ---------- one open connection per mailbox ----------
const pool = new Map(); // `${session}/${account}` -> entry
async function connect(s, acc) {
  const key = `${s.id}/${acc.id}`; let e = pool.get(key);
  if (e && (e.dead || e.client.usable === false && e.ready)) { pool.delete(key); e = null; }
  if (!e) {
    const password = s.passwords[acc.id];
    if (!password) throw Object.assign(new Error('password'), { authenticationFailed: true });
    e = { used: Date.now(), ready: false, tree: null };
    e.promise = (async () => {
      e.client = new ImapFlow({ ...(await imapOptions(acc, password)), disableAutoIdle: true });
      e.client.on('close', () => { e.dead = true; }); e.client.on('error', () => { e.dead = true; });
      await e.client.connect(); e.ready = true;
    })();
    pool.set(key, e);
    e.promise.catch(() => { if (pool.get(key) === e) pool.delete(key); });
  }
  e.used = Date.now(); await e.promise; return e;
}
const close = (k, e) => { pool.delete(k); e.promise.then(() => e.client.logout()).catch(() => e.client?.close()); };
setInterval(() => { for (const [k, e] of pool) if (Date.now() - e.used > 5 * 60e3) close(k, e); }, 30e3).unref();
export function closeSession(sid) { for (const [k, e] of pool) if (k.startsWith(sid + '/')) close(k, e); }
export function closeAccount(sid, aid) { const e = pool.get(`${sid}/${aid}`); if (e) close(`${sid}/${aid}`, e); }
export async function shutdown() { for (const e of pool.values()) e.client?.close(); }
async function withFolder(s, acc, path, fn) {
  const e = await connect(s, acc); let lock; const was = e.client.mailbox?.path;
  try { lock = await e.client.getMailboxLock(path); }
  catch (err) { if (e.dead) throw err; throw friendly('That folder is no longer there', 404); }
  // A folder that was already open only learns about new mail when it asks.
  try { if (was === e.client.mailbox?.path) await e.client.noop(); return await fn(e.client, e); } finally { lock.release(); e.used = Date.now(); }
}

// ---------- folders ----------
const ROLE = { '\\Inbox': 'inbox', '\\Sent': 'sent', '\\Drafts': 'drafts', '\\Trash': 'trash', '\\Junk': 'junk', '\\Archive': 'archive', '\\All': 'all' };
async function tree(s, acc, counts) {
  const e = await connect(s, acc);
  if (e.tree && !counts && Date.now() - e.treeAt < 60e3) return e.tree;
  const list = await e.client.list(counts ? { statusQuery: { unseen: true, messages: true } } : {});
  const ns = e.client.namespaces || {};
  // Mailboxes shared from another account have their own entry in the sidebar once added there.
  const shared = [...(ns.other || []), ...(ns.shared || [])].map((n) => n.prefix).filter(Boolean);
  const seen = new Set();
  e.tree = list.filter((f) => !f.flags.has('\\Noselect') && !shared.some((p) => f.path.startsWith(p)) && !/^(Shared Folders|Other Users)\b/i.test(f.path)).map((f) => {
    let role = ROLE[f.specialUse] || (f.path.toUpperCase() === 'INBOX' ? 'inbox' : /^archives?$/i.test(f.path) ? 'archive' : null);
    if (role && seen.has(role)) role = null; if (role) seen.add(role);
    return { path: f.path, name: f.name, role, unread: f.status?.unseen || 0, total: f.status?.messages || 0 };
  });
  // Gmail keeps archived mail in All Mail, which also holds a copy of everything else.
  const whole = e.tree.find((f) => f.role === 'all'); if (whole && !seen.has('archive')) { whole.role = 'archive'; whole.whole = true; }
  e.treeAt = Date.now(); return e.tree;
}
export const folders = (s, acc) => tree(s, acc, true);
async function byRole(s, acc, role, create) {
  const f = (await tree(s, acc)).find((x) => x.role === role); if (f) return f.path;
  if (!create) return null;
  const name = { archive: 'Archive', sent: 'Sent', drafts: 'Drafts', trash: 'Trash', junk: 'Junk' }[role];
  const e = await connect(s, acc); await e.client.mailboxCreate(name).catch(() => {}); e.tree = null; return name;
}
export async function createFolder(s, acc, name) {
  const e = await connect(s, acc); const r = await e.client.mailboxCreate(name); e.tree = null;
  if (!r.created) throw friendly('A folder with this name is already there');
}
export async function deleteFolder(s, acc, path) {
  const f = (await tree(s, acc)).find((x) => x.path === path);
  if (!f || f.role) throw friendly('This folder cannot be deleted');
  const st = await withFolder(s, acc, path, async (c) => c.mailbox.exists);
  if (st) throw friendly('Move or delete the messages in this folder first');
  const e = await connect(s, acc); await e.client.mailboxClose().catch(() => {}); await e.client.mailboxDelete(path); e.tree = null;
}

// ---------- message list ----------
const people = (l) => (l || []).map((a) => ({ name: a.name || '', email: (a.address || '').toLowerCase() }));
function leaves(node, out = []) { if (!node) return out; if (node.childNodes) node.childNodes.forEach((n) => leaves(n, out)); else out.push(node); return out; }
const isFile = (n) => n.disposition === 'attachment' || (!/^text\/|^multipart\//.test(n.type) && !(n.id && n.disposition !== 'attachment') && (n.dispositionParameters?.filename || n.parameters?.name));
const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', nbsp: ' ', '#39': "'", apos: "'", zwnj: '', shy: '', rsquo: '’', lsquo: '‘', ldquo: '“', rdquo: '”', ndash: '–', mdash: '—', hellip: '…' };
function snippet(buf, node) {
  let t; const enc = (node.encoding || '').toLowerCase();
  if (enc === 'base64') t = Buffer.from(buf.toString('latin1').replace(/[^A-Za-z0-9+/=]/g, ''), 'base64');
  else if (enc === 'quoted-printable') t = Buffer.from(buf.toString('latin1').replace(/=\r?\n/g, '').replace(/=[0-9A-F]?$/i, '').replace(/=([0-9A-F]{2})/gi, (_, h) => String.fromCharCode(parseInt(h, 16))), 'latin1');
  else t = buf;
  try { t = new TextDecoder(node.parameters?.charset || 'utf-8').decode(t); } catch { t = t.toString('utf8'); }
  if (node.type === 'text/html') t = t.replace(/<(style|script|head|title)[\s\S]*?(<\/\1>|$)/gi, ' ').replace(/<!--[\s\S]*?(-->|$)/g, ' ').replace(/<[^>]*(>|$)/g, ' ').replace(/&(#?\w+);/g, (m, k) => ENT[k] ?? (k[0] === '#' ? String.fromCodePoint(Math.min(0x10ffff, +(k[1] === 'x' ? '0' + k.slice(1) : k.slice(1)) || 32)) : ' '));
  return t.replace(/\ufffd+$/, '').replace(/https?:\/\/\S{40,}/g, '').replace(/[=_*~#\-–—]{4,}/g, ' ').replace(/[\s\u200b-\u200f\u034f\ufeff\u00ad]+/g, ' ').trim().slice(0, 180);
}
async function rows(c, acc, path, range, uid) {
  const out = []; const need = new Map();
  for await (const m of c.fetch(range, { uid: true, flags: true, envelope: true, internalDate: true, bodyStructure: true, size: true, headers: ['references', 'in-reply-to'] }, { uid })) {
    const v = m.envelope || {}; const parts = leaves(m.bodyStructure);
    const body = parts.find((p) => p.type === 'text/plain' && !isFile(p)) || parts.find((p) => p.type === 'text/html' && !isFile(p));
    const row = {
      acc: acc.id, path, uid: m.uid, date: +(m.internalDate || v.date || 0), subject: v.subject || '', from: people(v.from)[0] || { name: '', email: '' }, to: people(v.to).slice(0, 5),
      seen: m.flags.has('\\Seen'), starred: m.flags.has('\\Flagged'), answered: m.flags.has('\\Answered'), draft: m.flags.has('\\Draft'),
      files: parts.filter(isFile).map((p) => p.dispositionParameters?.filename || p.parameters?.name || 'file').slice(0, 4),
      mid: v.messageId || '', refs: (m.headers?.toString().match(/<[^<>\s]+>/g) || []).slice(0, 30), snippet: '',
    };
    out.push(row);
    if (body) { const k = body.part || '1'; if (!need.has(k)) need.set(k, []); need.get(k).push([row, body]); }
  }
  for (const [part, list] of need) {
    const map = new Map(list.map((x) => [x[0].uid, x]));
    for await (const m of c.fetch([...map.keys()].join(','), { uid: true, bodyParts: [{ key: part, start: 0, maxLength: map.values().next().value[1].type === 'text/html' ? 6000 : 700 }] }, { uid: true })) {
      const buf = m.bodyParts?.values().next().value; const x = map.get(m.uid);
      if (buf && x) x[0].snippet = snippet(buf, x[1]);
    }
  }
  return out;
}
// "from:rana invoice" and plain words both work.
function toSearch(q, filter) {
  const s = {}; const and = [];
  if (filter === 'unread') s.seen = false;
  if (filter === 'starred') s.flagged = true;
  let rest = q.replace(/\b(from|to|subject):(?:"([^"]+)"|(\S+))/gi, (_, k, a, b) => { s[k.toLowerCase()] = a || b; return ' '; });
  rest = rest.replace(/\bis:unread\b/gi, () => { s.seen = false; return ' '; }).replace(/\bis:starred\b/gi, () => { s.flagged = true; return ' '; }).replace(/\s+/g, ' ').trim();
  if (rest) s.or = [{ from: rest }, { to: rest }, { subject: rest }, { body: rest }];
  return Object.keys(s).length ? s : null;
}
export async function list(s, { accounts, folder, query, filter, cursor }) {
  let at = {}; try { at = JSON.parse(Buffer.from(cursor, 'base64url').toString()) || {}; } catch {}
  const errors = []; const starred = folder === 'starred';
  let search = toSearch(query, starred ? 'starred' : filter === 'files' ? '' : filter);
  const everywhere = starred || !!query;
  const sources = (await Promise.all(accounts.map(async (acc) => {
    try {
      const t = await tree(s, acc);
      const paths = everywhere && !(query && ['trash', 'junk'].includes(folder)) ? t.filter((f) => !['trash', 'junk', 'all', ...(starred ? ['drafts'] : [])].includes(f.role)) : t.filter((f) => f.role === folder || f.path === folder);
      const whole = everywhere && t.find((f) => f.whole);
      return (whole && !['trash', 'junk'].includes(folder) ? [whole] : paths).map((f) => ({ acc, path: f.path }));
    } catch (e) { errors.push({ acc: acc.id, code: e.authenticationFailed ? 'password' : 'offline' }); return []; }
  }))).flat();
  const perAccount = new Map();
  for (const x of sources) { if (!perAccount.has(x.acc.id)) perAccount.set(x.acc.id, []); perAccount.get(x.acc.id).push(x); }
  const got = [];
  await Promise.all([...perAccount.values()].map(async (list) => {
    for (const { acc, path } of list) {
      const key = `${acc.id}/${path}`; const skip = at[key] || 0; if (skip < 0) continue;
      try {
        await withFolder(s, acc, path, async (c) => {
          let r, more;
          if (search) {
            const uids = ((await c.search(search, { uid: true })) || []).sort((a, b) => b - a); const pick = uids.slice(skip, skip + PAGE);
            r = pick.length ? await rows(c, acc, path, pick.join(','), true) : []; more = uids.length > skip + PAGE;
          } else {
            const top = c.mailbox.exists - skip; const from = Math.max(1, top - PAGE + 1);
            r = top > 0 ? await rows(c, acc, path, `${from}:${top}`, false) : []; more = from > 1;
          }
          got.push({ key, skip, more, rows: r.sort((a, b) => b.date - a.date) });
        });
      } catch (e) { if (!errors.some((x) => x.acc === acc.id)) errors.push({ acc: acc.id, code: e.authenticationFailed ? 'password' : 'offline' }); }
    }
  }));
  // Merge the newest of each folder; what does not fit stays for the next page.
  const all = got.flatMap((g) => g.rows.map((r) => ({ g, r }))).sort((a, b) => b.r.date - a.r.date).slice(0, PAGE);
  const next = { ...at }; let more = false;
  for (const g of got) {
    const taken = all.filter((x) => x.g === g).length; next[g.key] = g.skip + taken;
    if (g.more || taken < g.rows.length) more = true; else next[g.key] = -1;
  }
  let messages = all.map((x) => x.r); if (filter === 'files') messages = messages.filter((m) => m.files.length);
  return { messages, cursor: more ? Buffer.from(JSON.stringify(next)).toString('base64url') : null, errors };
}

// ---------- reading ----------
const parsed = new Map(); // the few messages opened last, so attachments open at once
async function load(s, acc, path, uid) {
  if (!Number.isInteger(uid) || uid < 1) throw friendly('That message is no longer there', 404);
  const key = [s.id, acc.id, path, uid].join('|');
  if (parsed.has(key)) { const p = parsed.get(key); parsed.delete(key); parsed.set(key, p); return p; }
  const raw = await source(s, acc, path, uid); const p = await simpleParser(raw, { skipTextToHtml: true, skipTextLinks: true });
  parsed.set(key, p); setTimeout(() => parsed.delete(key), 10 * 60e3).unref();
  while (parsed.size > 12) parsed.delete(parsed.keys().next().value);
  return p;
}
export async function source(s, acc, path, uid) {
  return withFolder(s, acc, path, async (c) => {
    const m = await c.fetchOne(String(uid), { source: true }, { uid: true });
    if (!m?.source) throw friendly('That message is no longer there', 404);
    return m.source;
  });
}
const addr = (h) => people((Array.isArray(h) ? h : h ? [h] : []).flatMap((x) => x.value.flatMap((v) => (v.group ? v.group : v))));
export async function read(s, acc, path, uid) {
  const p = await load(s, acc, path, uid);
  await withFolder(s, acc, path, (c) => c.messageFlagsAdd(String(uid), ['\\Seen'], { uid: true }));
  return {
    acc: acc.id, path, uid, subject: p.subject || '', from: addr(p.from)[0] || { name: '', email: '' }, to: addr(p.to), cc: addr(p.cc), bcc: addr(p.bcc), replyTo: addr(p.replyTo),
    date: +(p.date || 0), html: p.html || '', text: p.text || '', mid: p.messageId || '', refs: [].concat(p.references || []),
    unsubscribe: /<(https:\/\/[^>]+)>/.exec(String(p.headerLines?.find((h) => h.key === 'list-unsubscribe')?.line || ''))?.[1] || '',
    files: p.attachments.map((a, i) => ({ i, name: a.filename || (a.contentType === 'message/rfc822' ? 'message.eml' : 'file'), type: a.contentType, size: a.size, inline: !!a.related })),
  };
}
export async function attachment(s, acc, path, uid, i) {
  const a = (await load(s, acc, path, uid)).attachments[i]; if (!a) return null;
  return { filename: a.filename || 'file', contentType: a.contentType, content: a.content };
}
const baseSubject = (v) => v.replace(/^(\s*(re|fwd?|aw|sv|antw)(\[\d+\])?\s*:\s*)+/i, '').trim();
export async function thread(s, acc, path, uid) {
  const me = await withFolder(s, acc, path, async (c) => (await rows(c, acc, path, String(uid), true))[0]);
  if (!me) throw friendly('That message is no longer there', 404);
  // Some servers cannot search the References header, so find messages with the same subject
  // and keep only those whose message ids really link to this one.
  const out = new Map([[`${path}/${uid}`, me]]); const subject = baseSubject(me.subject);
  if (subject && !me.draft) {
    const t = await tree(s, acc); const here = [...new Set([path, ...t.filter((f) => ['inbox', 'sent', 'archive'].includes(f.role)).map((f) => f.path)])];
    const found = [];
    for (const p of here) {
      await withFolder(s, acc, p, async (c) => {
        const uids = (await c.search({ subject }, { uid: true })) || [];
        if (uids.length) found.push(...(await rows(c, acc, p, uids.sort((x, y) => x - y).slice(-60).join(','), true)));
      }).catch(() => {});
    }
    const ids = new Set([me.mid, ...me.refs].filter(Boolean)); let grew = true;
    while (grew) {
      grew = false;
      for (const r of found) {
        const k = `${r.path}/${r.uid}`; if (out.has(k) || !(ids.has(r.mid) || r.refs.some((x) => ids.has(x)))) continue;
        out.set(k, r); [r.mid, ...r.refs].forEach((x) => x && ids.add(x)); grew = true;
      }
    }
  }
  const mids = new Set(); const list = [];
  for (const m of [...out.values()].sort((a, b) => a.date - b.date)) { if (m.draft && m !== me) continue; if (m.mid && mids.has(m.mid) && m !== me) continue; mids.add(m.mid); list.push(m); }
  return { messages: list };
}

// ---------- actions ----------
export async function act(s, items, action, target) {
  const groups = new Map();
  for (const i of items) { const k = `${i.acc.id}\n${i.path}`; if (!groups.has(k)) groups.set(k, { acc: i.acc, path: i.path, uids: [] }); groups.get(k).uids.push(i.uid); }
  const flags = { read: ['add', '\\Seen'], unread: ['remove', '\\Seen'], star: ['add', '\\Flagged'], unstar: ['remove', '\\Flagged'] }[action];
  const role = { archive: 'archive', trash: 'trash', spam: 'junk', inbox: 'inbox' }[action];
  const moved = [];
  if (!flags && !role && !['move', 'delete'].includes(action)) throw friendly('Unknown action');
  if (action === 'move' && new Set(items.map((i) => i.acc.id)).size > 1) throw friendly('Choose messages from one mailbox to move them to a folder');
  for (const g of groups.values()) {
    const uids = g.uids.filter((u) => Number.isInteger(u) && u > 0).join(','); if (!uids) continue;
    if (flags) { await withFolder(s, g.acc, g.path, (c) => (flags[0] === 'add' ? c.messageFlagsAdd(uids, [flags[1]], { uid: true }) : c.messageFlagsRemove(uids, [flags[1]], { uid: true }))); continue; }
    if (action === 'delete') {
      const f = (await tree(s, g.acc)).find((x) => x.path === g.path);
      if (!['trash', 'junk', 'drafts'].includes(f?.role)) throw friendly('Only messages in Trash, Spam and Drafts can be deleted for good');
      await withFolder(s, g.acc, g.path, (c) => c.messageDelete(uids, { uid: true })); continue;
    }
    const to = role ? await byRole(s, g.acc, role, true) : (await tree(s, g.acc)).find((x) => x.path === target)?.path;
    if (!to) throw friendly('That folder is no longer there', 404);
    if (to === g.path) continue;
    const r = await withFolder(s, g.acc, g.path, (c) => c.messageMove(uids, to, { uid: true }));
    if (r?.uidMap) for (const [from, uid] of r.uidMap) moved.push({ acc: g.acc.id, path: to, uid, was: { path: g.path, uid: from } });
  }
  return { ok: true, moved };
}
export async function empty(s, acc, role) {
  const path = await byRole(s, acc, role); if (!path) return;
  await withFolder(s, acc, path, async (c) => { if (c.mailbox.exists) await c.messageDelete('1:*'); });
}

// ---------- contacts: read from recent mail, nothing is stored ----------
const known = new Map();
export async function contacts(s) {
  const k = known.get(s.id); if (k && Date.now() - k.at < 10 * 60e3) return k.list;
  const map = new Map(); const mine = new Set(s.user.accounts.map((a) => a.email));
  await Promise.all(s.user.accounts.map(async (acc) => {
    for (const role of ['sent', 'inbox']) {
      try {
        const path = await byRole(s, acc, role); if (!path) continue;
        await withFolder(s, acc, path, async (c) => {
          const n = c.mailbox.exists; if (!n) return;
          for await (const m of c.fetch(`${Math.max(1, n - 299)}:${n}`, { envelope: true })) {
            for (const p of people(role === 'sent' ? [...(m.envelope.to || []), ...(m.envelope.cc || [])] : m.envelope.from)) {
              if (!p.email || mine.has(p.email) || /no-?reply|donotreply|mailer-daemon/.test(p.email)) continue;
              const o = map.get(p.email) || { ...p, n: 0 }; o.n += role === 'sent' ? 5 : 1; if (!o.name) o.name = p.name; map.set(p.email, o);
            }
          }
        });
      } catch {}
    }
  }));
  const list = [...map.values()].sort((a, b) => b.n - a.n).slice(0, 600).map(({ name, email }) => ({ name, email }));
  known.set(s.id, { at: Date.now(), list }); setTimeout(() => known.delete(s.id), 10 * 60e3).unref();
  return list;
}

// ---------- writing ----------
const ADDRESS = /^[^\s@<>"',;:\\]+@[^\s@<>"',;:\\]+\.[^\s@<>"',;:\\]+$/;
const recipients = (l) => (Array.isArray(l) ? l : []).slice(0, 200).map((p) => {
  const address = String(p.email || '').trim(); if (!ADDRESS.test(address)) throw friendly(`“${address.slice(0, 80)}” is not a complete email address`);
  return { name: String(p.name || '').replace(/[\r\n]+/g, ' ').slice(0, 100), address };
});
const midList = (v) => [].concat(v || []).filter((x) => /^<[^<>\s]{1,900}>$/.test(x)).slice(-30);
function plain(html) {
  return html.replace(/<(style|script)[\s\S]*?<\/\1>/gi, '').replace(/<br\s*\/?>/gi, '\n').replace(/<li[^>]*>/gi, '\n• ').replace(/<\/(p|div|h\d|blockquote|tr|ul|ol)>/gi, '\n').replace(/<[^>]+>/g, '')
    .replace(/&(#?\w+);/g, (m, k) => ENT[k] ?? m).replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}
async function compose(s, acc, b, draft) {
  const files = []; let size = 0;
  for (const f of (Array.isArray(b.files) ? b.files : []).slice(0, 50)) {
    const a = f.upload ? getUpload(s.id, String(f.upload)) : f.from ? await attachment(s, find(s, f.from.acc), String(f.from.path), +f.from.uid, +f.from.i) : null;
    if (!a) throw friendly(`The file “${String(f.name || '').slice(0, 80)}” has to be attached again`);
    size += a.content.length; files.push(a);
  }
  if (size > 25 * 1024 * 1024) throw friendly('Attachments can be up to 25 MB together');
  // Pictures pasted into the text travel as parts of the message, not as data in the HTML.
  let html = String(b.html || ''); 
  html = html.replace(/src="data:(image\/(?:png|jpeg|gif|webp));base64,([A-Za-z0-9+/=]+)"/g, (_, type, data) => {
    const cid = `${crypto.randomBytes(8).toString('hex')}@sjnmail`; files.push({ cid, contentType: type, content: Buffer.from(data, 'base64'), filename: `image.${type.split('/')[1]}`, contentDisposition: 'inline' }); return `src="cid:${cid}"`;
  });
  const domain = acc.email.split('@')[1];
  const msg = {
    from: { name: acc.name || '', address: acc.email }, to: recipients(b.to), cc: recipients(b.cc), bcc: recipients(b.bcc),
    subject: String(b.subject || '').replace(/[\r\n]+/g, ' ').slice(0, 990), html: `<div dir="auto">${html}</div>`, text: plain(html), attachments: files,
    inReplyTo: midList(b.inReplyTo)[0], references: midList(b.references), date: new Date(), messageId: `<${crypto.randomUUID()}@${domain}>`,
  };
  if (!draft && !(msg.to.length + msg.cc.length + msg.bcc.length)) throw friendly('Add at least one recipient');
  return msg;
}
const find = (s, id) => { const a = s.user.accounts.find((x) => x.id === id); if (!a) throw friendly('That mailbox is not in your list', 404); return a; };
const build = (msg, keepBcc) => new Promise((ok, no) => { const m = new MailComposer(msg).compile(); m.keepBcc = keepBcc; m.build((e, b) => (e ? no(e) : ok(b))); });
async function dropDraft(s, d) {
  if (!d?.uid) return; const acc = s.user.accounts.find((a) => a.id === d.acc); if (!acc) return;
  const path = await byRole(s, acc, 'drafts'); if (path !== d.path) return;
  await withFolder(s, acc, path, (c) => c.messageDelete(String(+d.uid), { uid: true })).catch(() => {});
}
async function append(s, acc, role, raw, flags) {
  const path = await byRole(s, acc, role, true); const e = await connect(s, acc);
  const r = await e.client.append(path, raw, flags, new Date()); return { acc: acc.id, path, uid: r?.uid || null };
}
export async function saveDraft(s, acc, b) {
  // An address that is still being typed must not stop the draft from being saved.
  for (const k of ['to', 'cc', 'bcc']) b[k] = (Array.isArray(b[k]) ? b[k] : []).filter((p) => ADDRESS.test(p.email || ''));
  const raw = await build(await compose(s, acc, b, true), true);
  const draft = await append(s, acc, 'drafts', raw, ['\\Draft', '\\Seen']);
  await dropDraft(s, b.draft); return { draft };
}

const outbox = new Map();
const UNDO = 6000;
export async function queue(s, acc, b) {
  if (!s.passwords[acc.id]) throw Object.assign(new Error('password'), { authenticationFailed: true });
  const msg = await compose(s, acc, b, false);
  const [raw, copy] = await Promise.all([build(msg, false), build(msg, true)]);
  // Until the mail server accepts the message, a copy stays in Drafts, so nothing can be lost.
  const draft = await append(s, acc, 'drafts', copy, ['\\Draft', '\\Seen']); await dropDraft(s, b.draft);
  const id = crypto.randomBytes(9).toString('hex'); const job = { sid: s.id, state: 'waiting', draft }; outbox.set(id, job);
  job.timer = setTimeout(async () => {
    job.state = 'sending';
    try {
      const t = await smtpTransport(acc, s.passwords[acc.id]);
      const info = await t.sendMail({ envelope: { from: acc.email, to: [...msg.to, ...msg.cc, ...msg.bcc].map((x) => x.address) }, raw }); t.close();
      job.state = 'sent'; job.rejected = info.rejected || [];
    } catch (e) {
      console.error('send failed', e.code || '', e.responseCode || '', e.response || e.message);
      job.state = 'failed'; job.error = e.code === 'EAUTH' ? 'The password for this mailbox has changed.' : e.responseCode ? `The mail server refused the message: ${String(e.response).slice(0, 200)}` : 'The mail server did not answer.';
      return;
    } finally { setTimeout(() => outbox.delete(id), 10 * 60e3).unref(); }
    // From here on the message is gone. A problem below must not make it look unsent.
    try {
      if (acc.host !== PROVIDERS.gmail.imap) await append(s, acc, 'sent', copy, ['\\Seen']);
      await dropDraft(s, draft); known.delete(s.id);
      if (b.answers?.uid) await withFolder(s, find(s, b.answers.acc), String(b.answers.path), (c) => c.messageFlagsAdd(String(+b.answers.uid), ['\\Answered'], { uid: true }));
    } catch (e) { console.error('after send', e.message); }
    job.done = true;
  }, UNDO);
  return { id, wait: UNDO };
}
export function undo(s, id) { const j = outbox.get(id); if (!j || j.sid !== s.id || j.state !== 'waiting') return false; clearTimeout(j.timer); j.state = 'undone'; return j.draft; }
export function sendStatus(s, id) { const j = outbox.get(id); if (!j || j.sid !== s.id) return { state: 'unknown' }; return { state: j.state, error: j.error, rejected: j.rejected }; }
