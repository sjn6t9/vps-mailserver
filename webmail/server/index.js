// SJN Mail: one webmail for many mailboxes. Plain Node HTTP server.
// It talks to the existing mail server over IMAP and SMTP and stores no mail itself.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import * as store from './store.js';
import * as mail from './mail.js';

const PORT = +process.env.PORT || 8890;
const BIND = process.env.BIND || '0.0.0.0';
const PUB = process.env.PUBLIC_DIR || path.join(path.dirname(fileURLToPath(import.meta.url)), 'public');
const DEV = process.env.INSECURE_COOKIE === '1';
const COOKIE = DEV ? 'sjnmail' : '__Host-sjnmail';
const MB = 1024 * 1024;

class HttpError extends Error {
  constructor(status, message, code) { super(message); this.status = status; this.code = code; }
}
const bad = (m) => new HttpError(400, m);

// ---------- helpers ----------
const SECURITY = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
  'X-Robots-Tag': 'noindex, nofollow',
  'Content-Security-Policy':
    "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self' data: blob: https: http:; connect-src 'self'; manifest-src 'self'; worker-src 'self'; frame-src 'self' blob:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
};
function send(req, res, status, body, headers = {}) {
  let buf = Buffer.isBuffer(body) ? body : Buffer.from(body ?? '');
  const h = { ...SECURITY, ...headers };
  if (buf.length > 1200 && /json|text|javascript|svg/.test(h['Content-Type'] || '') && /\bgzip\b/.test(req.headers['accept-encoding'] || '')) {
    buf = zlib.gzipSync(buf); h['Content-Encoding'] = 'gzip'; h.Vary = 'Accept-Encoding';
  }
  h['Content-Length'] = buf.length;
  res.writeHead(status, h); res.end(buf);
}
const json = (req, res, status, obj, headers) =>
  send(req, res, status, JSON.stringify(obj), { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers });

function readBody(req, limit) {
  return new Promise((ok, no) => {
    const parts = []; let n = 0;
    req.on('data', (c) => {
      n += c.length;
      if (n > limit) { no(new HttpError(413, 'That is too large')); req.destroy(); } else parts.push(c);
    });
    req.on('end', () => ok(Buffer.concat(parts)));
    req.on('error', no);
  });
}
async function readJson(req, limit = 3 * MB) {
  const b = await readBody(req, limit);
  try { const o = JSON.parse(b.toString('utf8') || '{}'); if (o && typeof o === 'object') return o; } catch {}
  throw bad('The request could not be read');
}
const cookies = (req) => Object.fromEntries((req.headers.cookie || '').split(/;\s*/).filter(Boolean).map((c) => {
  const i = c.indexOf('='); return [c.slice(0, i), c.slice(i + 1)];
}));
// Caddy appends the real client address as the last entry.
const clientIp = (req) => (req.headers['x-forwarded-for'] || '').split(',').pop().trim() || req.socket.remoteAddress;

// Wrong passwords are counted here, before the mail server sees them. The mail server
// would otherwise block this app's own address, which would lock everyone out.
const fails = new Map();
const knownIps = new Set();
function limiter(key, max, span = 15 * 60e3) {
  const now = Date.now(); const list = (fails.get(key) || []).filter((t) => now - t < span);
  fails.set(key, list);
  if (list.length >= max) throw new HttpError(429, 'Too many wrong passwords. Try again in 15 minutes.');
  return () => { list.push(now); };
}
setInterval(() => { for (const [k, v] of fails) if (!v.some((t) => Date.now() - t < 864e5)) fails.delete(k); }, 60e3).unref();

const EMAIL = /^[^\s@<>"',;:\\/]{1,64}@[a-z0-9.-]{1,190}\.[a-z0-9-]{2,}$/i;
const cleanEmail = (v) => {
  const e = String(v || '').trim().toLowerCase();
  if (!EMAIL.test(e)) throw bad('Enter a full email address, such as info@example.com');
  return e;
};
const text = (v, max) => String(v ?? '').replace(/[\r\n\0]+/g, ' ').trim().slice(0, max);

async function check(acc, password, limits) {
  try { await mail.verify(acc, password); }
  catch (e) {
    if (e.authenticationFailed) { limits.forEach((f) => f()); throw new HttpError(400, mail.refusal(acc, e)); }
    if (e.friendly) throw e;
    console.error('connect failed', acc.host || 'local', e.code || e.message);
    throw new HttpError(502, 'The mail server did not answer. Try again in a minute.');
  }
}
const publicAccount = (a, s) => ({
  id: a.id, email: a.email, name: a.name, signature: a.signature || '', showPhoto: a.showPhoto !== false, color: a.color,
  external: !!a.host, provider: mail.providerOf(a), primary: a.email === s.owner, needsPassword: !s.passwords[a.id],
});

// ---------- API ----------
const routes = {
  'POST /api/login': async ({ req, res }) => {
    const b = await readJson(req, 10e3);
    const email = cleanEmail(b.email); const password = String(b.password || '');
    if (!password || password.length > 500) throw bad('Enter your password');
    const ip = clientIp(req);
    const limits = [limiter('ip:' + ip, 12), limiter('mail:' + email, 8)];
    const away = await mail.detect(email);
    if (away && away !== 'own') throw bad('This first page is for mailboxes on your own mail server, such as hello@sjn.bd. Sign in with one of those, then press + to add this mailbox.');
    // Strangers share one daily limit. Someone who has signed in from this address before does not.
    if (!knownIps.has(ip)) limits.push(limiter('strangers', 80, 864e5));
    await check({ email }, password, limits); knownIps.add(ip);
    const { token, maxAge } = await store.login(email, password, req.headers['user-agent']);
    json(req, res, 200, { ok: true }, {
      'Set-Cookie': `${COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${DEV ? '' : '; Secure'}`,
    });
  },
  'POST /api/logout': async ({ req, res, s }) => {
    store.logout(s.token); mail.closeSession(s.id);
    json(req, res, 200, { ok: true }, { 'Set-Cookie': `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${DEV ? '' : '; Secure'}` });
  },
  'GET /api/me': async ({ s }) => ({ accounts: s.user.accounts.map((a) => publicAccount(a, s)), settings: s.user.settings || {} }),
  'POST /api/settings': async ({ req, s }) => {
    const b = await readJson(req, 5e3); const o = {};
    if (['light', 'dark', 'auto'].includes(b.theme)) o.theme = b.theme;
    if (['comfortable', 'compact'].includes(b.density)) o.density = b.density;
    if (typeof b.images === 'boolean') o.images = b.images;
    s.user.settings = { ...s.user.settings, ...o }; store.saveUser(s.user);
    return { settings: s.user.settings };
  },

  'GET /api/detect': async ({ q }) => ({ provider: await mail.detect(cleanEmail(q.get('email'))) }),
  'POST /api/accounts': async ({ req, s }) => {
    const b = await readJson(req, 10e3); const email = cleanEmail(b.email); const typed = String(b.password || '');
    if (!typed || typed.length > 500) throw bad('Enter the password');
    let acc = s.user.accounts.find((a) => a.email === email);
    if (!acc && s.user.accounts.length >= 20) throw bad('You can add up to 20 mailboxes');
    const fresh = { email };
    // Giving a new password for a mailbox that is already here keeps its servers.
    if (b.provider === 'keep') { if (!acc) throw bad('That mailbox is not in your list'); Object.assign(fresh, { host: acc.host, smtp: acc.smtp }); b.provider = mail.providerOf(acc); b.icloud ||= acc.smtpUser; }
    else if (b.provider && b.provider !== 'own') {
      const p = mail.PROVIDERS[b.provider];
      if (b.provider === 'custom') {
        fresh.host = text(b.imap, 200).toLowerCase(); fresh.smtp = text(b.smtp, 200).toLowerCase();
        if (![fresh.host, fresh.smtp].every((h) => /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(h) && !/^[\d.]+$/.test(h))) throw bad('Enter both server names, such as imap.example.com');
      } else if (p) { fresh.host = p.imap; fresh.smtp = p.smtp; } else throw bad('Choose where this mailbox is');
    }
    const password = mail.prepare(b.provider, fresh, typed, b.icloud);
    const limits = [limiter('ip:' + clientIp(req), 12), limiter('mail:' + email, 8)];
    await check(fresh, password, limits);
    if (acc) { Object.assign(acc, { host: fresh.host, smtp: fresh.smtp, user: fresh.user, smtpUser: fresh.smtpUser }); if (b.name) acc.name = text(b.name, 80); mail.closeAccount(s.id, acc.id); }
    else { acc = store.newAccount(s.user, { ...fresh, name: text(b.name, 80) }); s.user.accounts.push(acc); }
    store.setPassword(s, acc, password);
    return { account: publicAccount(acc, s) };
  },
  'POST /api/accounts/update': async ({ req, s }) => {
    const b = await readJson(req, 200e3); const a = account(s, b.id);
    if (b.name !== undefined) a.name = text(b.name, 80);
    if (b.signature !== undefined) a.signature = String(b.signature).slice(0, 100e3);
    if (typeof b.showPhoto === 'boolean') a.showPhoto = b.showPhoto;
    if (/^#[0-9a-f]{6}$/i.test(b.color || '')) a.color = b.color;
    store.saveUser(s.user); return { account: publicAccount(a, s) };
  },
  'POST /api/accounts/remove': async ({ req, s }) => {
    const b = await readJson(req, 5e3); const a = account(s, b.id);
    if (a.email === s.owner) throw bad('This is the mailbox you signed in with. Sign out instead.');
    s.user.accounts = s.user.accounts.filter((x) => x !== a); delete s.passwords[a.id];
    mail.closeAccount(s.id, a.id); store.saveUser(s.user); return { ok: true };
  },

  // Profile pictures. One set on a mailbox of this server is seen by everyone who uses this webmail.
  'POST /api/photo': async ({ req, s, q }) => {
    const email = cleanEmail(q.get('email')); const buf = await readBody(req, 1 * MB);
    if (buf.length && !store.imageType(buf)) throw bad('Choose a JPG, PNG or WebP picture');
    const own = s.user.accounts.find((a) => a.email === email && !a.host && s.passwords[a.id]);
    return { version: store.setPhoto(own ? null : s.user.key, email, buf) };
  },
  'POST /api/photos': async ({ req, s }) => {
    const b = await readJson(req, 50e3); const out = {};
    for (const e of (Array.isArray(b.emails) ? b.emails : []).slice(0, 300)) out[e] = store.photoVersion(s.user.key, String(e).toLowerCase());
    return { photos: out };
  },
  'GET /api/photo': async ({ req, res, s, q }) => {
    const buf = store.getPhoto(s.user.key, String(q.get('email') || '').toLowerCase());
    if (!buf) throw new HttpError(404, 'No picture');
    send(req, res, 200, buf, { 'Content-Type': store.imageType(buf), 'Cache-Control': 'private, max-age=31536000, immutable' });
  },

  'GET /api/folders': async ({ s }) => {
    const out = await Promise.all(s.user.accounts.map(async (a) => {
      try { return { id: a.id, folders: await mail.folders(s, a) }; }
      catch (e) { return { id: a.id, folders: [], error: e.authenticationFailed ? 'password' : 'offline' }; }
    }));
    return { accounts: out };
  },
  'POST /api/folders': async ({ req, s }) => {
    const b = await readJson(req, 5e3); const name = text(b.name, 60).replace(/[/\\*%"]/g, '');
    if (!name) throw bad('Enter a folder name');
    await mail.createFolder(s, account(s, b.acc), name); return { ok: true };
  },
  'POST /api/folders/remove': async ({ req, s }) => {
    const b = await readJson(req, 5e3); await mail.deleteFolder(s, account(s, b.acc), String(b.path)); return { ok: true };
  },
  'GET /api/messages': async ({ s, q }) => mail.list(s, {
    accounts: q.get('acc') && q.get('acc') !== 'all' ? [account(s, q.get('acc'))] : s.user.accounts,
    folder: q.get('folder') || 'inbox', query: (q.get('q') || '').slice(0, 200), filter: q.get('filter') || '', cursor: q.get('cursor') || '',
  }),
  'GET /api/message': async ({ s, q }) => mail.read(s, account(s, q.get('acc')), String(q.get('path')), +q.get('uid')),
  'GET /api/thread': async ({ s, q }) => mail.thread(s, account(s, q.get('acc')), String(q.get('path')), +q.get('uid')),
  'GET /api/source': async ({ req, res, s, q }) => {
    const raw = await mail.source(s, account(s, q.get('acc')), String(q.get('path')), +q.get('uid'));
    send(req, res, 200, raw, { 'Content-Type': 'application/octet-stream', 'Content-Disposition': 'attachment; filename="message.eml"', 'Cache-Control': 'no-store' });
  },
  'GET /api/attachment': async ({ req, res, s, q }) => {
    const a = await mail.attachment(s, account(s, q.get('acc')), String(q.get('path')), +q.get('uid'), +q.get('i'));
    if (!a) throw new HttpError(404, 'This attachment is no longer there');
    const inline = q.get('inline') === '1' && /^(image\/(png|jpeg|gif|webp)|application\/pdf)$/.test(a.contentType);
    send(req, res, 200, a.content, {
      'Content-Type': inline ? a.contentType : 'application/octet-stream',
      'Content-Disposition': `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(a.filename).replace(/['()*]/g, (c) => '%' + c.charCodeAt(0).toString(16))}`,
      'Cache-Control': 'private, max-age=3600',
    });
  },
  'POST /api/action': async ({ req, s }) => {
    const b = await readJson(req, 500e3);
    const items = (Array.isArray(b.items) ? b.items : []).slice(0, 1000).map((i) => ({ acc: account(s, i.acc), path: String(i.path), uid: +i.uid }));
    if (!items.length) throw bad('Choose at least one message');
    return mail.act(s, items, String(b.action), b.target ? String(b.target) : '');
  },
  'POST /api/empty': async ({ req, s }) => {
    const b = await readJson(req, 5e3); if (!['trash', 'junk'].includes(b.folder)) throw bad('Only Trash and Spam can be emptied');
    const list = b.acc && b.acc !== 'all' ? [account(s, b.acc)] : s.user.accounts;
    for (const a of list) if (s.passwords[a.id]) await mail.empty(s, a, b.folder);
    return { ok: true };
  },
  'GET /api/contacts': async ({ s }) => ({ contacts: await mail.contacts(s) }),

  'POST /api/upload': async ({ req, s, q }) => {
    const buf = await readBody(req, 25 * MB);
    return store.putUpload(s.id, text(q.get('name'), 200) || 'file', text(q.get('type'), 100), buf);
  },
  'POST /api/draft': async ({ req, s }) => { const b = await readJson(req, 12 * MB); return mail.saveDraft(s, account(s, b.acc), b); },
  'POST /api/send': async ({ req, s }) => { const b = await readJson(req, 12 * MB); return mail.queue(s, account(s, b.acc), b); },
  'POST /api/send/undo': async ({ req, s }) => { const b = await readJson(req, 5e3); return { undone: mail.undo(s, String(b.id)) }; },
  'GET /api/send/status': async ({ s, q }) => mail.sendStatus(s, String(q.get('id'))),
};
function account(s, id) {
  const a = s.user.accounts.find((x) => x.id === id);
  if (!a) throw new HttpError(404, 'That mailbox is not in your list');
  return a;
}

// ---------- static files ----------
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json', '.png': 'image/png' };
const files = new Map();
for (const f of fs.readdirSync(PUB)) files.set('/' + f, fs.readFileSync(path.join(PUB, f)));

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  try {
    if (!url.pathname.startsWith('/api/')) {
      if (!['GET', 'HEAD'].includes(req.method)) throw new HttpError(405, 'Not allowed');
      const name = files.has(url.pathname) ? url.pathname : '/index.html';
      const ext = path.extname(name);
      return send(req, res, 200, files.get(name), { 'Content-Type': TYPES[ext] || 'application/octet-stream', 'Cache-Control': ext === '.woff2' ? 'public, max-age=31536000, immutable' : 'no-cache' });
    }
    if (url.pathname === '/api/health') return json(req, res, 200, { ok: true });
    const key = `${req.method} ${url.pathname}`; const fn = routes[key];
    if (!fn) throw new HttpError(404, 'Not found');
    // Another website cannot set this header, so it cannot act with your sign-in.
    if (req.method !== 'GET') {
      if (req.headers['x-sjn-mail'] !== '1') throw new HttpError(403, 'Not allowed');
      const o = req.headers.origin; if (o && new URL(o).host !== req.headers.host) throw new HttpError(403, 'Not allowed');
    }
    let s = null;
    if (key !== 'POST /api/login') {
      s = await store.session(cookies(req)[COOKIE]);
      if (!s) throw new HttpError(401, 'Sign in to continue', 'signin');
    }
    const out = await fn({ req, res, s, q: url.searchParams });
    if (!res.headersSent) json(req, res, 200, out ?? { ok: true });
  } catch (e) {
    if (res.headersSent) return res.destroy();
    let { status, message, code } = e;
    if (e.authenticationFailed) { status = 409; message = 'The password for this mailbox has changed. Enter the new one.'; code = 'password'; }
    if (!(e instanceof HttpError) && !e.authenticationFailed && !e.friendly) {
      console.error(req.method, url.pathname, e.code || '', e.responseText || e.message); status = 500; message = 'Something went wrong on the server. Try again.';
    }
    json(req, res, status || 400, { error: message, code });
  }
});
server.requestTimeout = 5 * 60e3;
server.listen(PORT, BIND, () => console.log('SJN Mail is running on port ' + PORT));
for (const sig of ['SIGTERM', 'SIGINT']) process.on(sig, async () => { await mail.shutdown(); process.exit(0); });
process.on('unhandledRejection', (e) => console.error('unhandled', e?.message || e));
