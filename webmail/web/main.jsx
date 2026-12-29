import { createRoot } from 'react-dom/client';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { api, setSignOut } from './api.js';
import { Avatar, Ctx, Icon, IconButton, Menu, PhotoButton, Sheet, useApp, when, who } from './ui.jsx';
import { Compose, blankDraft, draftFrom, faces, makeFace, signature } from './compose.jsx';
import { LABEL, Reader } from './reader.jsx';
import { cleanFragment, textToHtml } from './html.js';
import { Spring, follow, phone, project, rubber, useDrawer } from './motion.js';
import './app.css';

const Mark = ({ size = 34 }) => <svg width={size} height={size} viewBox="0 0 64 64" aria-hidden="true"><path d="M6 21 32 39l26-18v26a6 6 0 0 1-6 6H12a6 6 0 0 1-6-6z" fill="#fff" /><path d="M7 15a6 6 0 0 1 5-3h40a6 6 0 0 1 5 3L32 32z" fill="#7f94ff" /></svg>;

function SignIn({ onDone }) {
  const [err, setErr] = useState(''); const [busy, setBusy] = useState(false); const [show, setShow] = useState(false);
  return <main className="signin"><div className="hello"><Mark size={64} /><h1>All your mail,<br />one sign-in.</h1></div>
    <form onSubmit={async (e) => { e.preventDefault(); setBusy(true); setErr(''); const f = e.target; try { await api.post('login', { email: f.email.value, password: f.password.value }); onDone(); } catch (x) { setErr(x.message); setBusy(false); } }}>
      <h2>Sign in to SJN Mail</h2><p>Use any mailbox on your mail server. You can add the others afterwards.</p>
      <label>Email<input name="email" type="email" autoComplete="username" autoCapitalize="off" required autoFocus /></label>
      <label>Password<span className="pw"><input name="password" type={show ? 'text' : 'password'} autoComplete="current-password" required /><button type="button" onClick={() => setShow(!show)}>{show ? 'Hide' : 'Show'}</button></span></label>
      {err && <p className="error" role="alert">{err}</p>}<button className="btn main big" disabled={busy}>{busy ? 'Signing in' : 'Sign in'}</button></form></main>;
}

const PLACES = [['own', 'My own mail server'], ['hostinger', 'Hostinger'], ['gmail', 'Gmail'], ['icloud', 'Apple iCloud'], ['yahoo', 'Yahoo'], ['outlook', 'Outlook'], ['custom', 'Another server']];
const Out = ({ to, children }) => <a href={to} target="_blank" rel="noopener noreferrer">{children}</a>;
const STEPS = {
  gmail: { title: 'Gmail needs an app password', why: 'Google does not accept your usual password here. Make a separate one, once:', steps: [<>Turn on <Out to="https://myaccount.google.com/signinoptions/two-step-verification">2-Step Verification</Out> in your Google account, if it is off.</>, <>Open <Out to="https://myaccount.google.com/apppasswords">App passwords</Out>, type SJN Mail as the name and press Create.</>, <>Copy the 16 letters Google shows and paste them below. Spaces do not matter.</>], label: 'App password from Google' },
  icloud: { title: 'Apple needs an app-specific password', why: 'Apple does not accept your usual Apple password here. Make a separate one, once:', steps: [<>Open <Out to="https://account.apple.com">account.apple.com</Out> and sign in.</>, <>Go to Sign-In and Security, then App-Specific Passwords, and press +.</>, <>Type SJN Mail as the name. Copy the password Apple shows and paste it below.</>], label: 'App-specific password from Apple' },
  yahoo: { title: 'Yahoo needs an app password', why: 'Yahoo does not accept your usual password here. Make a separate one, once:', steps: [<>Open <Out to="https://login.yahoo.com/account/security">Yahoo account security</Out>.</>, <>Find App passwords, type SJN Mail and create one.</>, <>Copy it and paste it below.</>], label: 'App password from Yahoo' },
};
function Steps({ of }) { const s = STEPS[of]; return s ? <div className="steps"><b>{s.title}</b><p>{s.why}</p><ol>{s.steps.map((x, i) => <li key={i}>{x}</li>)}</ol></div> : null; }
function AddMailbox({ account, onDone }) {
  const [place, setPlace] = useState(account?.provider || 'own'); const [err, setErr] = useState(''); const [busy, setBusy] = useState(false); const [found, setFound] = useState(''); const [email, setEmail] = useState(account?.email || '');
  const look = async (e) => { const v = e.target.value.trim(); setFound(''); if (!/^\S+@\S+\.\S+$/.test(v)) return; try { const { provider } = await api.get('detect', { email: v }); if (provider) { setPlace(provider); setFound(provider); setErr(''); } } catch {} };
  const askApple = place === 'icloud' && !account && /@./.test(email) && !/@(icloud|me|mac)\.com\s*$/i.test(email);
  return <form className="stack" onSubmit={async (e) => { e.preventDefault(); const f = e.target; setBusy(true); setErr(''); try { await api.post('accounts', { email, password: f.password.value, name: account ? undefined : f.name_.value, provider: account ? 'keep' : place, imap: f.imap?.value, smtp: f.smtp?.value, icloud: f.icloud?.value }); onDone(); } catch (x) { setErr(x.message); setBusy(false); } }}>
    {!account && <><label>Email<input name="email" type="email" autoComplete="off" autoCapitalize="off" required autoFocus value={email} onChange={(e) => setEmail(e.target.value)} onBlur={look} /></label><fieldset><legend>Where is this mailbox?</legend><div className="pick">{PLACES.map(([k, t]) => <label key={k} className={place === k ? 'on' : ''}><input type="radio" name="place" checked={place === k} onChange={() => { setPlace(k); setErr(''); }} />{t}</label>)}</div>{found && <p className="hint found">Found: this mailbox is on {found === 'own' ? 'your own mail server' : PLACES.find((p) => p[0] === found)[1]}.</p>}</fieldset></>}
    {place === 'outlook' ? <div className="steps"><b>Outlook cannot be added</b><p>Microsoft has stopped password sign-in from other apps, app passwords included. You can still read that mail here: in Outlook open Settings, Mail, Forwarding, and forward it to one of your mailboxes.</p></div> : <>
      <Steps of={place} />
      {!account && <label>Name people will see<input name="name_" placeholder="For example, MAM & MAM Overseas" /></label>}
      {askApple && <label>Your iCloud address<input name="icloud" type="email" autoCapitalize="off" placeholder="name@icloud.com" required /></label>}
      {place === 'custom' && !account && <><label>Incoming server (IMAP, port 993)<input name="imap" placeholder="imap.example.com" required /></label><label>Outgoing server (SMTP, port 465)<input name="smtp" placeholder="smtp.example.com" required /></label></>}
      <label>{STEPS[place]?.label || 'Password'}<input key={STEPS[place] ? 'open' : 'hidden'} name="password" type={STEPS[place] ? 'text' : 'password'} autoComplete={STEPS[place] ? 'off' : 'new-password'} autoCapitalize="off" autoCorrect="off" spellCheck={false} required autoFocus={!!account} /></label>
      {err && <p className="error" role="alert">{err}</p>}<button className="btn main" disabled={busy}>{busy ? 'Checking' : account ? 'Save password' : 'Add mailbox'}</button></>}</form>;
}

function Mailbox({ a, onBack, reload }) {
  const { photos, setPhoto, toast } = useApp(); const [name, setName] = useState(a.name); const [sig, setSig] = useState(a.signature); const [sure, setSure] = useState(false); const [show, setShow] = useState(a.showPhoto);
  return <div className="stack"><button type="button" className="btn quiet backline" onClick={onBack}><Icon n="back" size={18} />All mailboxes</button>
    <div className="profile"><PhotoButton email={a.email} className="bigface"><Avatar email={a.email} name={a.name} color={a.color} size={104} /><span><Icon n="camera" size={18} /></span></PhotoButton><div><b>{a.name || a.email}</b><small>{a.email}</small><div className="row"><PhotoButton email={a.email}>{photos[a.email] ? 'Change picture' : 'Add a picture'}</PhotoButton>{photos[a.email] && <button type="button" className="btn quiet" onClick={() => setPhoto(a.email, null).then(() => toast('Picture removed'))}>Remove</button>}</div></div></div>
    <label>Name people will see<input value={name} onChange={(e) => setName(e.target.value)} /></label><label>Signature<textarea rows={5} value={sig} onChange={(e) => setSig(e.target.value)} placeholder="Added under every message you write from this mailbox" /></label>
    <label className="switch"><input type="checkbox" checked={show} onChange={(e) => setShow(e.target.checked)} /><span>Send my picture with my mail<small>It appears beside your signature, in every mail app</small></span></label>
    {photos[a.email] && show && <div className="look"><small>People will see this under your message</small><div dangerouslySetInnerHTML={{ __html: signature({ ...a, name, signature: sig, showPhoto: true }) }} /></div>}
    <details className="gmailhelp"><summary>Show it beside my name in Gmail too</summary><p>Gmail takes that small picture from a Google account with the same address, not from the mail. It is free:</p><ol><li><a href="https://accounts.google.com/SignUpWithoutGmail" target="_blank" rel="noopener noreferrer">Create a Google account</a> and choose to use your existing email, {a.email}.</li><li>Google sends a code to this inbox. Type it in on Google’s page.</li><li>Add the same picture to that Google account and let anyone see it.</li></ol><p>It can take a few days, and Google decides where it shows.</p></details>
    <div className="row"><button type="button" className="btn main" onClick={async () => { try { await api.post('accounts/update', { id: a.id, name, signature: sig, showPhoto: show }); await reload(); toast('Mailbox saved'); onBack(); } catch (e) { toast(e.message); } }}>Save</button>
      {!a.primary && <button type="button" className="btn danger" onClick={async () => { if (!sure) return setSure(true); try { await api.post('accounts/remove', { id: a.id }); await reload(); toast('Mailbox removed from this app'); onBack(); } catch (e) { toast(e.message); } }}>{sure ? 'Yes, remove it' : 'Remove from this app'}</button>}</div>
    {sure && <p className="hint">The mail stays on the server. You can add the mailbox again at any time.</p>}</div>;
}
function Settings({ start, onClose, reload }) {
  const { accounts, settings, setSettings, signOut } = useApp(); const [view, setView] = useState(start?.replace(/^pw:/, '') || 'home'); const [ask, setAsk] = useState(/^pw:/.test(start || '')); const a = accounts.find((x) => x.id === view);
  const canAsk = typeof Notification !== 'undefined' && Notification.permission === 'default'; const [asked, setAsked] = useState(false);
  return <Sheet title={view === 'add' ? 'Add a mailbox' : a ? 'Mailbox' : 'Settings'} onClose={onClose}>
    {view === 'add' ? <AddMailbox onDone={async () => { await reload(); setView('home'); }} /> : a && (a.needsPassword || ask) ? <><p>Enter the current password for {a.email}.</p><AddMailbox account={a} onDone={async () => { await reload(); setAsk(false); setView('home'); }} /></> : a ? <Mailbox a={a} reload={reload} onBack={() => setView('home')} /> : <div className="stack">
      <h3>Mailboxes</h3><ul className="boxes">{accounts.map((x) => <li key={x.id}><button type="button" onClick={() => setView(x.id)}><Avatar email={x.email} name={x.name} color={x.color} size={48} /><span className="two"><b>{x.name || x.email}</b><small>{x.needsPassword ? 'Needs its password again' : x.email}</small></span><Icon n="settings" size={20} /></button></li>)}
        <li><button type="button" onClick={() => setView('add')}><span className="av plus"><Icon n="plus" /></span><span className="two"><b>Add a mailbox</b><small>Your domains, Gmail, Apple, Hostinger</small></span></button></li></ul>
      <h3>Look</h3><div className="pick">{[['auto', 'Same as device'], ['light', 'Day'], ['dark', 'Night']].map(([k, t]) => <label key={k} className={(settings.theme || 'auto') === k ? 'on' : ''}><input type="radio" name="theme" checked={(settings.theme || 'auto') === k} onChange={() => setSettings({ theme: k })} />{t}</label>)}</div>
      <label className="switch"><input type="checkbox" checked={!!settings.images} onChange={(e) => setSettings({ images: e.target.checked })} /><span>Always show pictures from the internet<small>Senders can then see when you open their mail</small></span></label>
      {canAsk && !asked && <button type="button" className="btn" onClick={() => Notification.requestPermission().finally(() => setAsked(true))}>Tell me about new mail on this device</button>}
      <button type="button" className="btn" onClick={signOut}><Icon n="signout" size={18} />Sign out</button></div>}</Sheet>;
}

function Side({ acc, folder, go, onAdd, folderList, unreadOf, problem }) {
  const { accounts, compose, toast, reloadFolders } = useApp(); const [naming, setNaming] = useState(false);
  const list = acc === 'all' ? [] : folderList[acc] || []; const own = list.filter((f) => !f.role); const n = (role) => (acc === 'all' ? accounts.map((a) => a.id) : [acc]).reduce((t, id) => t + ((folderList[id] || []).find((f) => f.role === role)?.unread || 0), 0);
  const drafts = (acc === 'all' ? accounts.map((a) => a.id) : [acc]).reduce((t, id) => t + ((folderList[id] || []).find((f) => f.role === 'drafts')?.total || 0), 0);
  const cur = accounts.find((a) => a.id === acc);
  return <><nav className="rail" aria-label="Mailboxes"><button type="button" className={`box ${acc === 'all' ? 'on' : ''}`} onClick={() => go('all', 'inbox')} aria-label="All mailboxes" title="All mailboxes"><span className="av every"><Icon n="all" size={24} /></span></button>
    {accounts.map((a) => <button type="button" key={a.id} className={`box ${acc === a.id ? 'on' : ''}`} onClick={() => go(a.id, 'inbox')} aria-label={`${a.email}, ${unreadOf(a.id)} unread`} title={a.email}><Avatar email={a.email} name={a.name} color={a.color} size={44} />{problem[a.id] || a.needsPassword ? <em className="warn">!</em> : unreadOf(a.id) > 0 && <em>{unreadOf(a.id) > 99 ? '99+' : unreadOf(a.id)}</em>}</button>)}
    <button type="button" className="box" onClick={onAdd} aria-label="Add a mailbox" title="Add a mailbox"><span className="av plus"><Icon n="plus" /></span></button></nav>
    <nav className="folders" aria-label="Folders"><div className="owner"><b>{cur ? cur.name || cur.email.split('@')[0] : 'All mailboxes'}</b><small>{cur ? cur.email : `${accounts.length} together`}</small></div>
      <button type="button" className="new desk" onClick={() => compose()}><Icon n="drafts" size={21} />Compose</button>
      <ul>{['inbox', 'starred', 'sent', 'drafts', 'archive', 'junk', 'trash'].map((r) => { const c = r === 'inbox' || r === 'junk' ? n(r) : r === 'drafts' ? drafts : 0; return <li key={r}><button type="button" className={folder === r ? 'on' : ''} aria-current={folder === r || undefined} onClick={() => go(acc, r)}><Icon n={r} size={21} />{LABEL[r]}{c > 0 && <span>{c}</span>}</button></li>; })}</ul>
      {acc !== 'all' && <><h3>Folders<IconButton n="plus" size={17} label="New folder" onClick={() => setNaming(!naming)} /></h3>{naming && <form onSubmit={async (e) => { e.preventDefault(); try { await api.post('folders', { acc, name: e.target.f.value }); setNaming(false); reloadFolders(); } catch (x) { toast(x.message); } }}><input name="f" autoFocus placeholder="Folder name" aria-label="Folder name" required /><button className="btn">Add</button></form>}
        <ul>{own.map((f) => <li key={f.path}><button type="button" className={folder === f.path ? 'on' : ''} onClick={() => go(acc, f.path)}><Icon n="folder" size={21} />{f.name}{f.unread > 0 && <span>{f.unread}</span>}</button></li>)}</ul></>}</nav></>;
}

// Puts messages of one conversation on one line.
function grouped(messages, flat) {
  if (flat) return messages.map((m) => ({ key: `${m.acc}/${m.path}/${m.uid}`, items: [m] }));
  const byId = new Map(); const groups = [];
  for (const m of messages) {
    const ids = [m.mid, ...m.refs].filter(Boolean).map((x) => m.acc + x); let g = ids.map((i) => byId.get(i)).find(Boolean);
    if (!g) { g = { key: `${m.acc}/${m.path}/${m.uid}`, items: [] }; groups.push(g); } g.items.push(m); ids.forEach((i) => byId.set(i, g));
  }
  return groups;
}
// What a swipe does in each folder: [to the right, to the left]
const SWIPE = { archive: ['inbox', 'trash'], trash: ['inbox', null], junk: ['inbox', null], sent: [null, 'trash'], drafts: [null, 'trash'] };
const DEED = { archive: ['archive', 'Archive'], inbox: ['inbox', 'Inbox'], trash: ['trash', 'Delete'] };
function Row({ g, folder, on, picked, onPick, onOpen, multi, outgoing, picking }) {
  const { act, accounts } = useApp(); const m = g.items[0]; const unread = g.items.some((x) => !x.seen); const starred = g.items.some((x) => x.starred); const a = accounts.find((x) => x.id === m.acc);
  const face = outgoing ? m.to[0] || { name: '', email: '' } : m.from; const files = [...new Set(g.items.flatMap((x) => x.files))]; const hold = useRef(); const held = useRef(false); const li = useRef(); const front = useRef(); const under = useRef(); const swiped = useRef(false); const back = ['archive', 'trash', 'junk'].includes(folder);
  const s = useMemo(() => new Spring(0, (x) => { if (!front.current) return; front.current.style.transform = x ? `translate3d(${x}px,0,0)` : ''; const u = under.current; u.dataset.side = x > 0 ? 'right' : x < 0 ? 'left' : ''; }), []);
  useEffect(() => () => s.stop(), []);
  const swipe = (e) => {
    if (e.pointerType !== 'touch' || picking || !phone()) return; const w = li.current.offsetWidth; const [r, l] = SWIPE[folder] || ['archive', 'trash']; let from = 0, armed = false; swiped.current = false;
    follow(e, { axis: 'x', start: () => { clearTimeout(hold.current); swiped.current = true; from = s.x; s.stop(); },
      move: (d) => { const x = from + d; const can = x > 0 ? r : l; s.set(can ? x : rubber(x, w) * 0.4); const now = !!can && Math.abs(x) > w * 0.36; if (now !== armed) { armed = now; under.current.classList.toggle('armed', now); if (now) navigator.vibrate?.(8); } },
      end: (d, v, cut) => { const x = s.x; const can = x > 0 ? r : l; const rest = x + project(v);
        if (!cut && can && Math.sign(rest) === Math.sign(x) && Math.abs(rest) > w * 0.36) { under.current.classList.add('armed'); s.to(Math.sign(x) * w, { v, response: 0.26, done: () => { const el = li.current; const go = () => act(g.items, can); if (!el) return go(); const a = el.animate([{ height: `${el.offsetHeight}px` }, { height: 0 }], { duration: 170, easing: 'cubic-bezier(.3,0,.2,1)', fill: 'forwards' }); a.onfinish = go; } }); }
        else { under.current.classList.remove('armed'); s.to(0, { v, damping: v ? 0.85 : 1, response: 0.32 }); } } });
  };
  const label = outgoing ? (m.to.length ? `To ${m.to.map(who).join(', ')}` : 'No recipient yet') : [...new Set(g.items.map((x) => x.from.name || x.from.email))].slice(0, 3).reverse().join(', ') || 'Unknown sender';
  return <li ref={li} onPointerDown={swipe} onClickCapture={(e) => { if (swiped.current) { e.stopPropagation(); e.preventDefault(); swiped.current = false; } }} className={`rowm ${unread ? 'unread' : ''} ${on ? 'on' : ''} ${picked ? 'picked' : ''}`} onTouchStart={() => { held.current = false; hold.current = setTimeout(() => { held.current = true; navigator.vibrate?.(12); onPick(); }, 480); }} onTouchMove={() => clearTimeout(hold.current)} onTouchEnd={() => clearTimeout(hold.current)} onContextMenu={(e) => { if (held.current) e.preventDefault(); }}>
    <div className="under" ref={under} aria-hidden="true">{(SWIPE[folder] || ['archive', 'trash']).map((k, i) => <span key={i} className={`${i ? 'l' : 'r'} ${k || 'none'}`}>{k && <><Icon n={DEED[k][0]} size={24} /><b>{DEED[k][1]}</b></>}</span>)}</div>
    <div className="front" ref={front}>
    <button type="button" className="face" aria-label={picked ? 'Unselect' : 'Select'} aria-pressed={picked} onClick={onPick}>{picked ? <span className="av tick"><Icon n="check" /></span> : <Avatar email={face.email} name={face.name} size={42} badge={multi ? a?.color : null} />}</button>
    <button type="button" className="line" onClick={() => { if (held.current) { held.current = false; return; } picking ? onPick() : onOpen(); }}><span className="top"><b>{label}</b>{g.items.length > 1 && <small>{g.items.length}</small>}<time>{when(m.date)}</time></span><span className="sub">{m.draft && <em>Draft </em>}{m.subject || 'No subject'}</span><span className="snip">{m.snippet || 'No text'}</span>
      {files.length > 0 && <span className="tags">{files.slice(0, 2).map((f) => <i key={f}><Icon n="clip" size={14} /><u>{f}</u></i>)}{files.length > 2 && <i>+{files.length - 2}</i>}</span>}</button>
    <span className="quick">{back ? <IconButton n="inbox" size={19} label="Move to Inbox" onClick={() => act(g.items, 'inbox')} /> : <IconButton n="archive" size={19} label="Archive" onClick={() => act(g.items, 'archive')} />}<IconButton n="trash" size={19} label="Delete" onClick={() => act(g.items, 'trash')} /><IconButton n={unread ? 'read' : 'unread'} size={19} label={unread ? 'Mark as read' : 'Mark as unread'} onClick={() => act(g.items, unread ? 'read' : 'unread')} /></span>
    <IconButton n="starred" fill={starred} className={`star ${starred ? 'gold' : ''}`} size={20} label={starred ? 'Remove star' : 'Star'} onClick={() => act(starred ? g.items : [m], starred ? 'unstar' : 'star', { quiet: true })} /></div></li>;
}
const EMPTY = { inbox: ['Nothing here yet', 'New mail will show up by itself.'], starred: ['No starred mail', 'Tap the star on a message to keep it here.'], sent: ['Nothing sent yet', 'Mail you send will be kept here.'], drafts: ['No drafts', 'Mail you start and do not send is saved here.'], archive: ['Archive is empty', 'Archive mail to clear your inbox without deleting it.'], junk: ['No spam', 'Suspicious mail lands here.'], trash: ['Trash is empty', 'Deleted mail waits here until you empty it.'] };

function Mail({ me, reload, signOut }) {
  const { accounts } = me; const [settings, setS] = useState(me.settings); const [acc, setAcc] = useState('all'); const [folder, setFolder] = useState('inbox'); const [filter, setFilter] = useState(''); const [q, setQ] = useState(''); const [typed, setTyped] = useState('');
  const [data, setData] = useState({ messages: [], cursor: null, errors: [], state: 'loading' }); const [open, setOpen] = useState(null); const [sel, setSel] = useState(() => new Set()); const [folderList, setFolderList] = useState({}); const [problem, setProblem] = useState({});
  const [photos, setPhotos] = useState({}); const [contacts, setContacts] = useState([]); const [writing, setWriting] = useState([]); const [drawer, setDrawer] = useState(false); const [sheet, setSheet] = useState(null); const [note, setNote] = useState(null); const [spin, setSpin] = useState(false);
  const turn = useRef(0); const searchBox = useRef(); const asked = useRef(new Set()); const last = useRef(null); const view = useRef({}); view.current = { acc, folder, q, filter, data, open };

  const toast = useCallback((text, action) => { const id = Math.random(); setNote({ id, text, action }); setTimeout(() => setNote((n) => (n?.id === id ? null : n)), action?.ms || 4500); }, []);
  const setSettings = (o) => { setS((s) => ({ ...s, ...o })); api.post('settings', o).catch((e) => toast(e.message)); };
  useEffect(() => { const r = document.documentElement; settings.theme && settings.theme !== 'auto' ? (r.dataset.theme = settings.theme) : delete r.dataset.theme; }, [settings.theme]);

  const load = useCallback(async (quiet) => {
    const v = view.current; const t = ++turn.current; if (!quiet) setData((d) => ({ ...d, messages: [], state: 'loading' }));
    try { const r = await api.get('messages', { acc: v.acc, folder: v.folder, q: v.q, filter: v.filter }); if (t === turn.current) setData({ ...r, state: 'ready' }); }
    catch (e) { if (t !== turn.current) return; quiet ? toast(e.message) : setData({ messages: [], cursor: null, errors: [], state: 'error', error: e.message }); }
  }, []);
  const reloadFolders = useCallback(async () => {
    const r = await api.get('folders'); setFolderList(Object.fromEntries(r.accounts.map((a) => [a.id, a.folders]))); setProblem(Object.fromEntries(r.accounts.filter((a) => a.error).map((a) => [a.id, a.error])));
    const box = r.accounts.map((a) => a.folders.find((f) => f.role === 'inbox')); const unread = box.reduce((t, f) => t + (f?.unread || 0), 0); const mark = box.map((f) => `${f?.total}/${f?.unread}`).join();
    document.title = `${unread ? `(${unread}) ` : ''}SJN Mail`; try { unread ? navigator.setAppBadge?.(unread) : navigator.clearAppBadge?.(); } catch {}
    const was = last.current; last.current = { mark, unread, total: box.reduce((t, f) => t + (f?.total || 0), 0) };
    if (was && was.mark !== mark) { if (last.current.total > was.total && unread > was.unread && document.hidden && typeof Notification !== 'undefined' && Notification.permission === 'granted') try { new Notification('New mail', { body: `${unread} unread in your inboxes`, icon: '/icon-180.png', tag: 'new' }); } catch {} return true; }
    return false;
  }, []);
  const refresh = useCallback(() => { reloadFolders().catch(() => {}); return load(true); }, []);
  useEffect(() => { load(); setSel(new Set()); }, [acc, folder, q, filter, accounts.length]);
  useEffect(() => {
    reloadFolders().catch(() => {}); const poll = () => reloadFolders().then((changed) => { const v = view.current; if (changed && v.data.messages.length <= 40) load(true); }).catch(() => {});
    const t = setInterval(poll, 25e3); const vis = () => !document.hidden && poll(); document.addEventListener('visibilitychange', vis); return () => { clearInterval(t); document.removeEventListener('visibilitychange', vis); };
  }, [accounts.length]);
  useEffect(() => { api.get('contacts').then((r) => setContacts(r.contacts)).catch(() => {}); }, [accounts.length]);
  useEffect(() => { // ask once for each new address whether it has a picture
    const want = [...new Set([...accounts.map((a) => a.email), ...data.messages.flatMap((m) => [m.from.email, ...m.to.map((p) => p.email)]), ...contacts.map((c) => c.email)])].filter((e) => e && !asked.current.has(e)).slice(0, 300); if (!want.length) return;
    want.forEach((e) => asked.current.add(e)); api.post('photos', { emails: want }).then((r) => setPhotos((p) => ({ ...p, ...Object.fromEntries(Object.entries(r.photos).filter(([, v]) => v)) }))).catch(() => want.forEach((e) => asked.current.delete(e)));
  }, [data.messages, contacts, accounts]);
  const setPhoto = async (email, blob) => { const r = await api.photo(email, blob); setPhotos((p) => { const n = { ...p }; r.version ? (n[email] = r.version) : delete n[email]; return n; }); };

  const [, drawn] = useState(0);
  useEffect(() => { for (const a of accounts) { if (photos[a.email]) makeFace(a.email, api.photoUrl(a.email, photos[a.email])).then(() => drawn((n) => n + 1)).catch(() => {}); else delete faces[a.email]; } }, [photos, accounts]);

  // The phone's back button closes what is open.
  const layer = open || drawer || sheet || writing.length ? 1 : 0;
  useEffect(() => { if (layer && !history.state?.layer) try { history.pushState({ layer: 1 }, ''); } catch {} }, [layer]);
  useEffect(() => { const f = () => { instant.current = true; setSheet(null); setDrawer(false); if (!document.querySelector('.compose')) setOpen(null); else document.querySelector('.compose [aria-label="Save and close"]')?.click(); }; addEventListener('popstate', f); return () => removeEventListener('popstate', f); }, []);

  const side = useRef(); const dragMenu = useDrawer(side, drawer, setDrawer);
  // On a phone the message slides in from the right and leaves the same way.
  const pane = useRef(); const [shown, setShown] = useState(null); const instant = useRef(false); const live = open || shown;
  const slide = useMemo(() => new Spring(1, (k) => { const p = pane.current; if (!p) return; const ls = p.previousElementSibling; if (!phone()) { p.style.transform = ls.style.transform = ''; return; } p.style.transform = `translate3d(${k * 0.1}%,0,0)`; ls.style.transform = `translate3d(${(k - 1000) * 0.022}%,0,0)`; }), []);
  useLayoutEffect(() => {
    if (open) { const fresh = !shown; setShown(open); if (phone()) { if (fresh) slide.set(1000); slide.to(0, { response: 0.36 }); } else slide.set(0); }
    else if (shown) { if (phone() && !instant.current) slide.to(1000, { response: 0.32, done: () => setShown(null) }); else { slide.set(1000); setShown(null); } } instant.current = false;
  }, [open]);

  const go = (a, f) => { setAcc(a); setFolder(f); setFilter(''); setQ(''); setTyped(''); setOpen(null); setDrawer(false); };
  const search = (t) => { setTyped(t); setQ(t.trim()); setOpen(null); setDrawer(false); };
  const flat = folder === 'drafts' || !!q; const groups = useMemo(() => grouped(data.messages, flat), [data.messages, flat]); const chosen = groups.filter((g) => sel.has(g.key));
  const same = (a, b) => a.acc === b.acc && a.path === b.path && a.uid === b.uid;
  const act = async (items, action, opt = {}) => {
    const flag = { read: { seen: true }, unread: { seen: false }, star: { starred: true }, unstar: { starred: false } }[action]; const before = view.current.data; const v = view.current;
    if (flag) setData((d) => ({ ...d, messages: d.messages.map((m) => (items.some((i) => same(i, m)) ? { ...m, ...flag } : m)) }));
    else { setData((d) => ({ ...d, messages: d.messages.filter((m) => !items.some((i) => same(i, m))) })); }
    if (!flag || action === 'unread') if (v.open && items.some((i) => v.open.items.some((m) => same(i, m)))) setOpen(null);
    setSel(new Set());
    try {
      const r = await api.post('action', { items: items.map(({ acc, path, uid }) => ({ acc, path, uid })), action, target: opt.target }); const n = items.length > 1 ? `${items.length} messages` : 'Message';
      if (!flag) { const text = { archive: `${n} archived`, trash: `${n} moved to Trash`, spam: `${n} moved to Spam`, inbox: `${n} moved to Inbox`, move: `${n} moved to ${opt.name}`, delete: `${n} deleted for good` }[action];
        toast(text, r.moved?.length ? { label: 'Undo', ms: 7000, run: async () => { const by = {}; for (const m of r.moved) (by[m.acc + '\n' + m.was.path] ||= []).push(m); for (const [k, l] of Object.entries(by)) await api.post('action', { items: l, action: 'move', target: k.split('\n')[1] }); refresh(); } } : null); }
      reloadFolders().catch(() => {}); if (!flag && view.current.data.messages.length < 15 && view.current.data.cursor) load(true);
    } catch (e) { setData(before); toast(e.message); }
  };
  const openGroup = async (g) => {
    const m = g.items[0];
    if (m.draft) { try { const d = await api.get('message', { acc: m.acc, path: m.path, uid: m.uid }); write({ acc: m.acc, to: d.to, cc: d.cc, bcc: d.bcc, subject: d.subject, html: d.html ? cleanFragment(d.html) : textToHtml(d.text), inReplyTo: d.refs.at(-1), references: d.refs, files: d.files.filter((f) => !f.inline).map((f) => ({ name: f.name, size: f.size, from: { acc: m.acc, path: m.path, uid: m.uid, i: f.i } })), draft: { acc: m.acc, path: m.path, uid: m.uid } }); } catch (e) { toast(e.message); } return; }
    setOpen(g); setData((d) => ({ ...d, messages: d.messages.map((x) => (g.items.some((i) => same(i, x)) ? { ...x, seen: true } : x)) })); const rest = g.items.slice(1).filter((x) => !x.seen); if (rest.length) api.post('action', { items: rest, action: 'read' }).catch(() => {}); setTimeout(() => reloadFolders().catch(() => {}), 1200);
  };
  const write = (d) => { setWriting((w) => [...w.slice(-1), { id: Math.random(), d }]); };
  const compose = (to) => { setDrawer(false); write(blankDraft(accounts, acc === 'all' ? accounts.find((a) => !a.needsPassword)?.id : acc, to)); };
  const sendMail = async (b, again) => {
    const { id, wait } = await api.post('send', b);
    toast('Sending', { label: 'Undo', ms: wait - 600, run: async () => { const r = await api.post('send/undo', { id }); if (r.undone) { write({ ...again, draft: r.undone }); toast('Not sent. You can edit it again.'); } else toast('It was already sent'); clearTimeout(watch); } });
    let tries = 0; let watch = setTimeout(async function look() { let r; try { r = await api.get('send/status', { id }); } catch { r = { state: 'sending' }; }
      if (r.state === 'sent') { toast(r.rejected?.length ? `Sent, but refused for ${r.rejected.join(', ')}` : 'Message sent'); setTimeout(refresh, 700); } else if (r.state === 'failed') toast(`Not sent. ${r.error} It is in Drafts.`, { label: 'Open Drafts', ms: 15000, run: () => go(b.acc, 'drafts') }); else if (r.state !== 'undone' && tries++ < 60) watch = setTimeout(look, 1500); }, wait + 500);
  };
  useEffect(() => { // keyboard, as in Gmail
    const k = (e) => { if (e.ctrlKey || e.metaKey || e.altKey || e.target.closest?.('input,textarea,[contenteditable]') || document.querySelector('.dialog')) return; const v = view.current; const list = grouped(v.data.messages, v.folder === 'drafts' || !!v.q); const i = v.open ? list.findIndex((g) => g.key === v.open.key) : -1;
      const f = { c: () => compose(), '/': () => searchBox.current.focus(), Escape: () => setOpen(null), u: () => setOpen(null), j: () => list[i + 1] && openGroup(list[i + 1]), k: () => i > 0 && openGroup(list[i - 1]), e: () => v.open && act(v.open.items, 'archive'), '#': () => v.open && act(v.open.items, 'trash'), r: () => document.querySelector('.answer .btn')?.click() }[e.key]; if (f) { e.preventDefault(); f(); } };
    addEventListener('keydown', k); return () => removeEventListener('keydown', k);
  });
  const more = async () => { const t = turn.current; setData((d) => ({ ...d, state: 'more' })); try { const r = await api.get('messages', { acc, folder, q, filter, cursor: data.cursor }); if (t === turn.current) setData((d) => ({ messages: [...d.messages, ...r.messages.filter((m) => !d.messages.some((x) => same(x, m)))], cursor: r.cursor, errors: d.errors, state: 'ready' })); } catch (e) { setData((d) => ({ ...d, state: 'ready' })); toast(e.message); } };
  const unreadOf = (id) => (folderList[id] || []).find((f) => f.role === 'inbox')?.unread || 0;
  const ctx = { accounts, photos, setPhoto, settings, setSettings, toast, act, compose, search, sendMail, refresh, signOut, folderList, reloadFolders };
  const cur = accounts.find((a) => a.id === acc); const title = q ? `Results for “${q}”` : LABEL[folder] || folder; const bad = accounts.filter((a) => (acc === 'all' || acc === a.id) && (a.needsPassword || problem[a.id])); const empty = EMPTY[folder] || ['This folder is empty', 'Move mail here from any message.']; const gone = ['trash', 'junk'].includes(folder);
  return <Ctx.Provider value={ctx}><div className={`app ${live ? 'reading' : ''} ${drawer ? 'drawn' : ''}`}>
    <header className="head"><IconButton n="menu" label="Mailboxes and folders" className="phone" onClick={() => setDrawer(true)} /><div className="brand desk"><Mark size={30} />SJN Mail</div>
      <form className="search" role="search" onSubmit={(e) => { e.preventDefault(); search(typed); searchBox.current.blur(); }}><Icon n="search" size={21} /><input ref={searchBox} value={typed} onChange={(e) => { setTyped(e.target.value); if (!e.target.value && q) setQ(''); }} placeholder={cur ? `Search ${cur.email}` : 'Search all mailboxes'} aria-label="Search mail" enterKeyHint="search" />{typed && <IconButton n="x" size={18} label="Clear search" onClick={() => { setTyped(''); setQ(''); }} />}</form>
      <button type="button" className="me" aria-label="Settings" title="Settings" onClick={() => setSheet('home')}><Avatar email={(cur || accounts[0]).email} name={(cur || accounts[0]).name} color={(cur || accounts[0]).color} size={38} /></button></header>
    <div className="shade" onClick={() => setDrawer(false)} /><aside className="side" ref={side} onPointerDown={dragMenu}><Side {...{ acc, folder: q ? '' : folder, go, folderList, unreadOf, problem }} onAdd={() => { setDrawer(false); setSheet('add'); }} /></aside>
    <main className="sheet"><section className="list" aria-label={title}>
      {chosen.length ? <div className="bar"><IconButton n="x" label="Clear selection" onClick={() => setSel(new Set())} /><b>{chosen.length} selected</b><span className="grow" />{(() => { const items = chosen.flatMap((g) => g.items); return <>{gone || folder === 'archive' ? <IconButton n="inbox" label="Move to Inbox" onClick={() => act(items, 'inbox')} /> : <IconButton n="archive" label="Archive" onClick={() => act(items, 'archive')} />}<IconButton n="trash" label={gone ? 'Delete for good' : 'Delete'} onClick={() => act(items, gone ? 'delete' : 'trash')} /><IconButton n={items.some((m) => !m.seen) ? 'read' : 'unread'} label={items.some((m) => !m.seen) ? 'Mark as read' : 'Mark as unread'} onClick={() => act(items, items.some((m) => !m.seen) ? 'read' : 'unread')} />{!gone && <IconButton n="junk" label="Report spam" onClick={() => act(items, 'spam')} />}<IconButton n="check" label="Select all on this page" onClick={() => setSel(new Set(groups.map((g) => g.key)))} /></>; })()}</div>
        : <div className="bar title"><h1>{title}</h1><span className="grow" />{!q && !['drafts', 'starred', 'sent'].includes(folder) && <button type="button" className={`btn chipb ${filter === 'unread' ? 'on' : ''}`} aria-pressed={filter === 'unread'} onClick={() => setFilter(filter ? '' : 'unread')}>Unread</button>}{gone && data.messages.length > 0 && <Menu button={(b) => <button type="button" className="btn chipb" {...b}>Empty</button>}><p>Everything in {LABEL[folder]} will be deleted for good.</p><button type="button" className="danger" onClick={async () => { try { await api.post('empty', { acc, folder }); toast(`${LABEL[folder]} emptied`); refresh(); } catch (e) { toast(e.message); } }}>Empty {LABEL[folder]}</button></Menu>}<IconButton n="refresh" label="Check for new mail" className={spin ? 'spin' : ''} onClick={async () => { setSpin(true); await refresh(); setSpin(false); }} /></div>}
      <div className="scroll">{bad.map((a) => <p className="notice" key={a.id}><span>{a.needsPassword || problem[a.id] === 'password' ? `${a.email} needs its password again.` : `${a.email} could not be reached.`}</span>{(a.needsPassword || problem[a.id] === 'password') && <button type="button" className="btn quiet" onClick={() => setSheet(`pw:${a.id}`)}>Enter password</button>}</p>)}
        {data.state === 'loading' ? <ul className="ghosts" aria-label="Loading">{[...Array(8)].map((_, i) => <li key={i}><i /><span><i /><i /></span></li>)}</ul> : data.state === 'error' ? <div className="empty"><h2>Mail could not be loaded</h2><p>{data.error}</p><button type="button" className="btn" onClick={() => load()}>Try again</button></div>
          : groups.length ? <><ul>{groups.map((g) => <Row key={g.key} g={g} folder={q ? '' : folder} on={open?.key === g.key} multi={acc === 'all'} outgoing={['sent', 'drafts'].includes(folder) && !q} picked={sel.has(g.key)} picking={sel.size > 0} onPick={() => setSel((s) => { const n = new Set(s); n.has(g.key) ? n.delete(g.key) : n.add(g.key); return n; })} onOpen={() => openGroup(g)} />)}</ul>{data.cursor && <button type="button" className="btn more" disabled={data.state === 'more'} onClick={more}>{data.state === 'more' ? 'Loading' : 'Show older mail'}</button>}</>
            : <div className="empty"><Icon n={q ? 'search' : LABEL[folder] ? folder : 'folder'} size={44} /><h2>{q ? 'No mail matches' : filter ? 'You have read everything' : empty[0]}</h2><p>{q ? 'Try a name, a word from the subject, or from:someone@example.com' : filter ? '' : empty[1]}</p></div>}</div></section>
      <section className="pane" ref={pane}>{live ? <Reader key={live.key} group={live} folder={folder} onClose={() => setOpen(null)} onReply={(k, m) => write(draftFrom(k, m, accounts))} /> : <div className="empty"><Mark size={72} /><h2>Choose a message to read</h2><p>Press C to write, / to search.</p></div>}</section></main>
    <button type="button" className="fab phone" onClick={() => compose()}><Icon n="drafts" size={23} />Compose</button>
    {writing.map((w, i) => <div key={w.id} className="slot" style={{ '--i': writing.length - 1 - i }}><Compose start={w.d} contacts={contacts} onClose={() => setWriting((l) => l.filter((x) => x.id !== w.id))} /></div>)}
    {sheet && <Settings start={sheet} reload={async () => { await reload(); reloadFolders().catch(() => {}); }} onClose={() => setSheet(null)} />}
    <div className="toasts" role="status">{note && <div className="toast" key={note.id}><span>{note.text}</span>{note.action && <button type="button" onClick={() => { const a = note.action; setNote(null); Promise.resolve(a.run()).catch((e) => toast(e.message)); }}>{note.action.label}</button>}</div>}</div>
  </div></Ctx.Provider>;
}

function App() {
  const [me, setMe] = useState(undefined); const [err, setErr] = useState('');
  const reload = useCallback(() => api.get('me').then((r) => { setErr(''); setMe(r); }).catch((e) => { if (e.status === 401) setMe(null); else setErr(e.message); }), []);
  useEffect(() => { setSignOut(() => setMe(null)); reload(); }, []);
  if (err && !me) return <main className="signin"><div className="hello"><Mark size={64} /><h1>Not connected</h1><p>{err}</p><button type="button" className="btn" onClick={reload}>Try again</button></div></main>;
  if (me === undefined) return <main className="signin"><div className="hello"><Mark size={64} /></div></main>;
  return me ? <Mail me={me} reload={reload} signOut={() => api.post('logout').finally(() => setMe(null))} /> : <SignIn onDone={reload} />;
}
// iPhone Home Screen apps report a height without the status bar, which left an empty band below.
if (navigator.standalone === true) {
  const fit = () => { const tall = innerHeight >= innerWidth ? Math.max(screen.width, screen.height) : Math.min(screen.width, screen.height); const lost = tall - innerHeight; document.documentElement.style.setProperty('--lost', `${lost > 0 && lost < 80 ? lost : 0}px`); };
  fit(); addEventListener('resize', fit); addEventListener('orientationchange', () => setTimeout(fit, 350));
}
createRoot(document.getElementById('root')).render(<App />);
