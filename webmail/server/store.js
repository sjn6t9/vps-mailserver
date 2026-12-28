// Accounts, sessions, profile pictures and upload files on disk.
//
// How passwords are kept: every linked mailbox password is encrypted with a key made from
// the password of the mailbox you signed in with. That key is itself kept only in a form
// that the cookie in your browser can open. The files on the server alone open nothing.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { promisify } from 'node:util';

const DATA = process.env.DATA_DIR || './data';
const dir = (...p) => { const d = path.join(DATA, ...p); fs.mkdirSync(d, { recursive: true, mode: 0o700 }); return d; };
const USERS = dir('users'), PHOTOS = dir('photos'), UPLOADS = dir('uploads');
const SESSIONS = path.join(DATA, 'sessions.json');
const DAYS = 30;
const scrypt = promisify(crypto.scrypt);
const sha = (v) => crypto.createHash('sha256').update(v).digest('hex');
const id = (n = 8) => crypto.randomBytes(n).toString('hex');

function writeFile(file, data) { // write whole, then swap, so a crash never leaves half a file
  const tmp = `${file}.${id(4)}.tmp`; fs.writeFileSync(tmp, data, { mode: 0o600 }); fs.renameSync(tmp, file);
}
const readJson = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };

function seal(key, value) {
  const iv = crypto.randomBytes(12); const c = crypto.createCipheriv('aes-256-gcm', key, iv);
  return Buffer.concat([iv, c.update(value), c.final(), c.getAuthTag()]).toString('base64');
}
function open(key, sealed) {
  try {
    const b = Buffer.from(sealed, 'base64'); const d = crypto.createDecipheriv('aes-256-gcm', key, b.subarray(0, 12));
    d.setAuthTag(b.subarray(-16)); return Buffer.concat([d.update(b.subarray(12, -16)), d.final()]);
  } catch { return null; }
}

const COLORS = ['#3a55f0', '#0b7a48', '#0e8291', '#b3432b', '#7a45c9', '#a0670a', '#c02f6d', '#3d6673'];
const users = new Map();
const userFile = (key) => path.join(USERS, key + '.json');
function loadUser(email) {
  const key = sha(email).slice(0, 32);
  if (!users.has(key)) { const u = readJson(userFile(key), null); if (u) users.set(key, { ...u, key }); }
  return users.get(key);
}
export function saveUser(u) { users.set(u.key, u); writeFile(userFile(u.key), JSON.stringify(u)); }
export function newAccount(user, { email, name, host, smtp, user: login, smtpUser }) {
  const used = user.accounts.map((a) => a.color);
  return { id: id(6), email, name: name || '', host, smtp, user: login, smtpUser, signature: '', color: COLORS.find((c) => !used.includes(c)) || COLORS[0] };
}

// ---------- sessions ----------
let saved = readJson(SESSIONS, {});
const live = new Map();
const saveSessions = () => writeFile(SESSIONS, JSON.stringify(saved));
const tokenKey = (token) => Buffer.from(crypto.hkdfSync('sha256', token, 'sjn-mail', 'session', 32));

export async function login(email, password) {
  let user = loadUser(email);
  if (!user) { user = { key: sha(email).slice(0, 32), email, salt: id(16), accounts: [], settings: {} }; user.accounts.push(newAccount(user, { email })); }
  let key = await scrypt(password, user.salt, 32, { N: 32768, r: 8, p: 1, maxmem: 128 * 1024 * 1024 });
  const own = user.accounts.find((a) => a.email === email);
  if (own.secret && !open(key, own.secret)) {
    // The main password was changed. Older sessions and the other saved passwords no longer open.
    for (const a of user.accounts) delete a.secret;
    for (const [h, s] of Object.entries(saved)) if (s.user === user.key) { delete saved[h]; live.delete(h); }
  }
  own.secret = seal(key, password); saveUser(user);
  const token = crypto.randomBytes(32).toString('base64url');
  const now = Date.now();
  for (const [h, s] of Object.entries(saved)) if (s.exp < now) delete saved[h];
  saved[sha(token)] = { user: user.key, email, key: seal(tokenKey(token), key), exp: now + DAYS * 864e5 };
  saveSessions();
  return { token, maxAge: DAYS * 86400 };
}
export async function session(token) {
  if (!token || token.length > 100) return null;
  const h = sha(token); const rec = saved[h];
  if (!rec || rec.exp < Date.now()) return null;
  if (live.has(h)) return live.get(h);
  const key = open(tokenKey(token), rec.key); const user = loadUser(rec.email);
  if (!key || !user) return null;
  const s = { id: h, token, owner: rec.email, user, key, passwords: {} };
  for (const a of user.accounts) { const p = a.secret && open(key, a.secret); if (p) s.passwords[a.id] = p.toString('utf8'); }
  live.set(h, s); return s;
}
export function setPassword(s, acc, password) {
  acc.secret = seal(s.key, password); saveUser(s.user);
  for (const o of live.values()) if (o.user === s.user) o.passwords[acc.id] = password;
}
export function logout(token) { const h = sha(token); delete saved[h]; live.delete(h); saveSessions(); fs.rmSync(path.join(UPLOADS, h), { recursive: true, force: true }); }

// ---------- profile pictures ----------
export function imageType(b) {
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.subarray(0, 8).toString('hex') === '89504e470d0a1a0a') return 'image/png';
  if (b.subarray(0, 4).toString() === 'RIFF' && b.subarray(8, 12).toString() === 'WEBP') return 'image/webp';
  return null;
}
const photoFile = (owner, email) => path.join(owner ? dir('photos', owner) : PHOTOS, sha(email) + '.img');
const findPhoto = (owner, email) => [photoFile(owner, email), photoFile(null, email)].find((f) => fs.existsSync(f));
export function setPhoto(owner, email, buf) {
  const f = photoFile(owner, email);
  if (!buf.length) { fs.rmSync(f, { force: true }); return null; }
  writeFile(f, buf); return Math.round(fs.statSync(f).mtimeMs);
}
export function photoVersion(owner, email) { const f = findPhoto(owner, email); return f ? Math.round(fs.statSync(f).mtimeMs) : null; }
export function getPhoto(owner, email) { const f = findPhoto(owner, email); return f ? fs.readFileSync(f) : null; }

// ---------- files waiting to be sent ----------
export function putUpload(sid, name, type, buf) {
  const d = path.join(UPLOADS, sid); fs.mkdirSync(d, { recursive: true, mode: 0o700 });
  let total = buf.length; for (const f of fs.readdirSync(d)) total += fs.statSync(path.join(d, f)).size;
  if (total > 200 * 1024 * 1024) throw Object.assign(new Error('Too many files are waiting. Send or remove some first.'), { friendly: true, status: 413 });
  const key = id(12); fs.writeFileSync(path.join(d, key), buf, { mode: 0o600 });
  fs.writeFileSync(path.join(d, key + '.json'), JSON.stringify({ name, type }), { mode: 0o600 });
  return { upload: key, name, type, size: buf.length };
}
export function getUpload(sid, key) {
  if (!/^[0-9a-f]{24}$/.test(key)) return null;
  const f = path.join(UPLOADS, sid, key); const m = readJson(f + '.json', null);
  return m && fs.existsSync(f) ? { filename: m.name, contentType: m.type || undefined, content: fs.readFileSync(f) } : null;
}
function sweep() {
  for (const d of fs.readdirSync(UPLOADS)) {
    const p = path.join(UPLOADS, d);
    for (const f of fs.readdirSync(p)) if (Date.now() - fs.statSync(path.join(p, f)).mtimeMs > 864e5) fs.rmSync(path.join(p, f));
    if (!fs.readdirSync(p).length) fs.rmdirSync(p);
  }
}
sweep(); setInterval(sweep, 36e5).unref();
