import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from './api.js';
import { Avatar, Icon, IconButton, Menu, bytes, useApp, when, who } from './ui.jsx';
import { useSheet } from './motion.js';
import { cleanFragment, escape, textToHtml } from './html.js';

const VALID = /^[^\s@<>"',;:\\]+@[^\s@<>"',;:\\]+\.[^\s@<>"',;:\\]+$/;
const parse = (t) => { const m = /^\s*"?([^"<]*?)"?\s*<([^>]+)>\s*$/.exec(t); return m ? { name: m[1].trim(), email: m[2].trim() } : { name: '', email: t.trim().replace(/[,;]+$/, '') }; };

function People({ label, value, onChange, contacts, autoFocus, children }) {
  const [t, setT] = useState(''); const [at, setAt] = useState(0); const [focus, setFocus] = useState(false); const ref = useRef();
  useEffect(() => { if (autoFocus) ref.current.focus(); }, []);
  const hits = useMemo(() => { const q = t.trim().toLowerCase(); if (!q) return []; return contacts.filter((c) => (c.name.toLowerCase().includes(q) || c.email.includes(q)) && !value.some((v) => v.email === c.email)).slice(0, 6); }, [t, contacts, value]);
  const add = (list) => { const l = list.filter((p) => p.email); if (l.length) onChange([...value, ...l.filter((p) => !value.some((v) => v.email === p.email))]); setT(''); setAt(0); };
  const commit = () => t.trim() && add(t.split(/[,;\n]+/).map(parse));
  return <div className="field people" onClick={() => ref.current.focus()}><span className="lab">{label}</span><div className="chips">
    {value.map((p, i) => <span key={p.email} className={`chip ${VALID.test(p.email) ? '' : 'wrong'}`} title={VALID.test(p.email) ? p.email : 'This address is not complete'}><Avatar email={p.email.toLowerCase()} name={p.name} size={22} />{who(p)}<button type="button" aria-label={`Remove ${who(p)}`} onClick={(e) => { e.stopPropagation(); onChange(value.filter((_, j) => j !== i)); }}><Icon n="x" size={14} /></button></span>)}
    <input ref={ref} aria-label={label} value={t} inputMode="email" autoComplete="off" autoCapitalize="off" autoCorrect="off" spellCheck={false}
      onChange={(e) => { const v = e.target.value; if (/[,;]\s*$/.test(v)) add(v.split(/[,;]+/).map(parse)); else { setT(v); setAt(0); } }}
      onFocus={() => setFocus(true)} onBlur={() => { setFocus(false); commit(); }} onPaste={(e) => { const v = e.clipboardData.getData('text'); if (/[,;\n]/.test(v)) { e.preventDefault(); add(v.split(/[,;\n]+/).map(parse)); } }}
      onKeyDown={(e) => {
        if (e.key === 'ArrowDown' && hits.length) { e.preventDefault(); setAt((at + 1) % hits.length); } else if (e.key === 'ArrowUp' && hits.length) { e.preventDefault(); setAt((at + hits.length - 1) % hits.length); }
        else if ((e.key === 'Enter' || e.key === 'Tab') && t.trim()) { e.preventDefault(); hits.length ? add([hits[at]]) : commit(); } else if (e.key === 'Backspace' && !t && value.length) onChange(value.slice(0, -1));
      }} />
  </div>{children}
    {focus && hits.length > 0 && <ul className="hits">{hits.map((c, i) => <li key={c.email} className={i === at ? 'on' : ''} onPointerDown={(e) => { e.preventDefault(); add([c]); }}><Avatar email={c.email} name={c.name} size={34} /><span><b>{c.name || c.email}</b>{c.name && <small>{c.email}</small>}</span></li>)}</ul>}
  </div>;
}

// The picture goes into the message itself, so every mail app can show it.
export const faces = {};
export async function makeFace(email, url) {
  if (faces[email]?.url === url) return; faces[email] = { url };
  const img = new Image(); img.src = url; await img.decode();
  const c = document.createElement('canvas'); c.width = c.height = 144; const g = c.getContext('2d'); g.beginPath(); g.arc(72, 72, 72, 0, 7); g.clip(); g.imageSmoothingQuality = 'high'; g.drawImage(img, 0, 0, 144, 144);
  if (faces[email]?.url === url) faces[email].src = c.toDataURL('image/png');
}
export function signature(a) {
  if (!a) return ''; const words = a.signature ? (a.signature.includes('<') ? cleanFragment(a.signature) : textToHtml(a.signature)) : ''; const face = a.showPhoto && faces[a.email]?.src;
  if (!face) return words ? `<div data-sig="1">${words}</div>` : '';
  return `<div data-sig="1"><table cellpadding="0" cellspacing="0" border="0" role="presentation"><tbody><tr><td valign="top" style="padding:4px 14px 0 0"><img src="${face}" width="60" height="60" alt="${escape(a.name || a.email)}" style="display:block;width:60px;height:60px;border-radius:30px"></td><td valign="middle" style="line-height:1.45">${words || `${a.name ? `<b>${escape(a.name)}</b><br>` : ''}${escape(a.email)}`}</td></tr></tbody></table></div>`;
}
// Works out recipients, subject and quoted text for a reply or a forward.
export function draftFrom(kind, m, accounts) {
  const mine = new Set(accounts.map((a) => a.email)); const acc = m.acc; const mineHere = accounts.find((a) => a.id === acc);
  const strip = (s) => s.replace(/^(\s*(re|fwd?)\s*:\s*)+/i, '');
  const inner = m.html ? cleanFragment(m.html) : textToHtml(m.text);
  const uniq = (l) => [...new Map(l.filter((p) => p.email).map((p) => [p.email, p])).values()];
  if (kind === 'forward') return { acc, to: [], cc: [], subject: `Fwd: ${strip(m.subject)}`, files: m.files.filter((f) => !f.inline).map((f) => ({ name: f.name, size: f.size, from: { acc, path: m.path, uid: m.uid, i: f.i } })),
    html: `<p><br></p>${signature(mineHere)}<div class="quote"><p>Forwarded message<br>From: ${escape(who(m.from))} &lt;${escape(m.from.email)}&gt;<br>Date: ${escape(when(m.date, true))}<br>Subject: ${escape(m.subject)}<br>To: ${escape(m.to.map(who).join(', '))}</p>${inner}</div>` };
  const sentByMe = mine.has(m.from.email); const main = sentByMe ? m.to : m.replyTo.length ? m.replyTo : [m.from];
  const cc = kind === 'all' ? uniq([...(sentByMe ? [] : m.to), ...m.cc]).filter((p) => !mine.has(p.email) && !main.some((x) => x.email === p.email)) : [];
  return { acc, to: uniq(main), cc, subject: `Re: ${strip(m.subject)}`, files: [], inReplyTo: m.mid, references: [...m.refs, m.mid].filter(Boolean), answers: { acc, path: m.path, uid: m.uid },
    html: `<p><br></p>${signature(mineHere)}<div class="quote"><p>On ${escape(when(m.date, true))}, ${escape(who(m.from))} wrote:</p><blockquote style="margin:0 0 0 2px;padding-left:14px;border-left:2px solid #c3cbe8">${inner}</blockquote></div>` };
}
export const blankDraft = (accounts, acc, to = []) => { const a = accounts.find((x) => x.id === acc) || accounts[0]; return { acc: a.id, to, cc: [], subject: '', files: [], html: `<p><br></p>${signature(a)}` }; };

export function Compose({ start, contacts, onClose }) {
  const { accounts, toast, sendMail, refresh } = useApp();
  const [d, setD] = useState({ bcc: [], ...start }); const [more, setMore] = useState(!!(start.cc?.length || start.bcc?.length));
  const [size, setSize] = useState('normal'); const [state, setState] = useState(''); const [busy, setBusy] = useState(false); const [drag, setDrag] = useState(false); const [linking, setLinking] = useState(null);
  const ed = useRef(); const pick = useRef(); const pic = useRef(); const draft = useRef(start.draft || null); const dirty = useRef(false); const saving = useRef(null); const closed = useRef(false); const now = useRef(d); now.current = d;
  const set = (o) => { dirty.current = true; setD((x) => ({ ...x, ...o })); };
  const acc = accounts.find((a) => a.id === d.acc) || accounts[0]; const reply = !!start.to?.length;
  useEffect(() => { ed.current.innerHTML = start.html || '<p><br></p>'; document.execCommand('defaultParagraphSeparator', false, 'p'); if (reply) { ed.current.focus({ preventScroll: true }); const r = document.createRange(); r.setStart(ed.current.firstChild || ed.current, 0); r.collapse(true); const s = getSelection(); s.removeAllRanges(); s.addRange(r); } }, []);
  const body = () => { const { acc, to, cc, bcc, subject, files, inReplyTo, references, answers } = now.current; return { acc, to, cc: cc || [], bcc: bcc || [], subject, inReplyTo, references, answers, html: ed.current.innerHTML, files: files.filter((f) => f.upload || f.from).map(({ upload, from, name }) => ({ upload, from, name })), draft: draft.current }; };
  const save = useCallback(async () => {
    if (closed.current || !dirty.current) return; if (saving.current) { await saving.current; if (!dirty.current) return; }
    dirty.current = false; setState('Saving');
    saving.current = api.post('draft', body()).then((r) => { draft.current = r.draft; setState('Saved in Drafts'); }).catch(() => { dirty.current = true; setState('Not saved yet'); });
    await saving.current; saving.current = null;
  }, []);
  useEffect(() => { const t = setInterval(save, 12e3); const h = () => document.hidden && save(); document.addEventListener('visibilitychange', h); return () => { clearInterval(t); document.removeEventListener('visibilitychange', h); }; }, [save]);
  const box = useRef(); const put = async () => { if (dirty.current) await save(); closed.current = true; onClose(); if (draft.current) { toast('Draft saved'); refresh(); } };
  const sheet = useSheet(box, put); const close = () => sheet.leave(put);
  const discard = async () => { closed.current = true; sheet.leave(onClose); await saving.current; const x = draft.current; if (x?.uid) await api.post('action', { items: [x], action: 'delete' }).catch(() => {}); toast('Draft deleted'); refresh(); };
  const attach = async (list) => {
    let total = now.current.files.reduce((a, f) => a + (f.size || 0), 0);
    for (const file of list) {
      total += file.size; if (total > 25 * 1048576) { toast('Attachments can be up to 25 MB together'); break; }
      const key = Math.random().toString(36).slice(2); set({ files: [...now.current.files, { key, name: file.name, size: file.size, p: 0 }] }); await 0;
      const upd = (o) => setD((x) => ({ ...x, files: x.files.map((f) => (f.key === key ? { ...f, ...o } : f)) }));
      now.current = { ...now.current, files: [...now.current.files.filter((f) => f.key !== key), { key, name: file.name, size: file.size, p: 0 }] };
      api.upload(file, (p) => upd({ p })).then((r) => { upd({ upload: r.upload, p: 1 }); dirty.current = true; }).catch((e) => { setD((x) => ({ ...x, files: x.files.filter((f) => f.key !== key) })); toast(e.message); });
    }
  };
  const picture = async (file) => {
    if (!file) return; const u = URL.createObjectURL(file); const img = new Image(); img.src = u;
    try { await img.decode(); } catch { toast('This picture could not be opened'); return; } finally { URL.revokeObjectURL(u); }
    const k = Math.min(1, 1200 / img.naturalWidth); const c = document.createElement('canvas'); c.width = img.naturalWidth * k; c.height = img.naturalHeight * k; const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(img, 0, 0, c.width, c.height);
    cmd('insertHTML', `<img src="${c.toDataURL('image/jpeg', 0.86)}" alt="" style="max-width:100%;height:auto">`);
  };
  const cmd = (n, v) => { ed.current.focus({ preventScroll: true }); document.execCommand(n, false, v); dirty.current = true; };
  const from = (id) => { const a = accounts.find((x) => x.id === id); const old = ed.current.querySelector('[data-sig]'); if (old) old.outerHTML = signature(a) || ''; else if (a.signature) { const q = ed.current.querySelector('.quote'); q ? q.insertAdjacentHTML('beforebegin', signature(a)) : ed.current.insertAdjacentHTML('beforeend', signature(a)); } set({ acc: id, answers: undefined }); };
  const send = async () => {
    const { to, cc = [], bcc = [], files } = now.current; const all = [...to, ...cc, ...bcc];
    if (!all.length) return toast('Add at least one recipient'); const w = all.find((p) => !VALID.test(p.email)); if (w) return toast(`“${w.email}” is not a complete email address`);
    if (files.some((f) => !f.upload && !f.from)) return toast('Wait until the files are attached');
    setBusy(true); closed.current = true; await saving.current;
    const b = body(); try { await sendMail(b, { ...now.current, html: b.html }); sheet.leave(onClose); } catch (e) { closed.current = false; setBusy(false); toast(e.message); }
  };
  return <section ref={box} className={`compose ${size} ${drag ? 'drag' : ''}`} role="dialog" aria-label="New message" onKeyDown={(e) => { if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); send(); } if (e.key === 'Escape' && !linking) { e.stopPropagation(); close(); } }}
    onDragOver={(e) => { e.preventDefault(); setDrag(true); }} onDragLeave={(e) => e.currentTarget === e.target && setDrag(false)} onDrop={(e) => { e.preventDefault(); setDrag(false); attach([...e.dataTransfer.files]); }}>
    <header className="grab" onPointerDown={sheet.grab} onDoubleClick={() => setSize(size === 'full' ? 'normal' : 'full')}><IconButton className="phone" n="back" label="Save and close" onClick={close} /><h2>{d.subject || 'New message'}<small aria-live="polite">{state}</small></h2>
      <IconButton className="desk" n="minimise" label={size === 'small' ? 'Open' : 'Minimise'} onClick={() => setSize(size === 'small' ? 'normal' : 'small')} /><IconButton className="desk" n="expand" label="Full size" onClick={() => setSize(size === 'full' ? 'normal' : 'full')} /><IconButton className="desk" n="x" label="Save and close" onClick={close} />
      <IconButton className="phone" n="clip" label="Attach files" onClick={() => pick.current.click()} /><IconButton className="phone go" n="sent" label="Send" onClick={send} disabled={busy} /></header>
    <div className="fields">
      <div className="field"><span className="lab">From</span><Menu align="left" button={(p) => <button type="button" className="from" {...p}><Avatar email={acc.email} name={acc.name} color={acc.color} size={26} /><span>{acc.name && <b>{acc.name}</b>} {acc.email}</span><Icon n="down" size={16} /></button>}>{accounts.map((a) => <button type="button" key={a.id} disabled={a.needsPassword} onClick={() => from(a.id)}><Avatar email={a.email} name={a.name} color={a.color} size={30} /><span className="two"><b>{a.name || a.email}</b>{a.name && <small>{a.email}</small>}</span></button>)}</Menu></div>
      <People label="To" value={d.to} onChange={(to) => set({ to })} contacts={contacts} autoFocus={!reply}>{!more && <button type="button" className="cc" onClick={() => setMore(true)}>Cc, Bcc</button>}</People>
      {more && <><People label="Cc" value={d.cc || []} onChange={(cc) => set({ cc })} contacts={contacts} /><People label="Bcc" value={d.bcc || []} onChange={(bcc) => set({ bcc })} contacts={contacts} /></>}
      <div className="field"><input className="subject" aria-label="Subject" placeholder="Subject" value={d.subject} onChange={(e) => set({ subject: e.target.value })} /></div>
    </div>
    <div className="write" onClick={(e) => e.target === e.currentTarget && ed.current.focus()}><div className="editor" ref={ed} contentEditable suppressContentEditableWarning role="textbox" aria-multiline="true" aria-label="Message" onInput={() => { dirty.current = true; }}
      onPaste={(e) => { const f = [...e.clipboardData.files]; if (f.length) { e.preventDefault(); const im = f.find((x) => x.type.startsWith('image/')); im ? picture(im) : attach(f); return; } const h = e.clipboardData.getData('text/html'); if (h) { e.preventDefault(); cmd('insertHTML', cleanFragment(h)); } }} />
      {d.files.length > 0 && <ul className="files">{d.files.map((f, i) => <li key={f.key || f.upload || i}><Icon n="clip" size={18} /><span>{f.name}<small>{f.upload || f.from ? bytes(f.size || 0) : `Attaching, ${Math.round((f.p || 0) * 100)}%`}</small></span><IconButton n="x" size={16} label={`Remove ${f.name}`} onClick={() => set({ files: d.files.filter((_, j) => j !== i) })} />{!(f.upload || f.from) && <i style={{ width: `${(f.p || 0) * 100}%` }} />}</li>)}</ul>}</div>
    {linking && <form className="linkbar" onSubmit={(e) => { e.preventDefault(); let u = e.target.u.value.trim(); if (u && !/^(https?:|mailto:|tel:)/i.test(u)) u = 'https://' + u; const s = getSelection(); ed.current.focus({ preventScroll: true }); s.removeAllRanges(); s.addRange(linking); if (u) linking.collapsed ? cmd('insertHTML', `<a href="${escape(u)}">${escape(u)}</a>`) : cmd('createLink', u); setLinking(null); }}><input name="u" autoFocus placeholder="Paste a link" aria-label="Link" onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); setLinking(null); } }} /><button className="btn">Add link</button></form>}
    <footer><button type="button" className="btn main desk" onClick={send} disabled={busy}><Icon n="sent" size={18} />Send</button>
      <span className="tools" onPointerDown={(e) => e.target.closest('button') && e.preventDefault()}>
        <IconButton n="bold" label="Bold" size={19} onClick={() => cmd('bold')} /><IconButton n="italic" label="Italic" size={19} onClick={() => cmd('italic')} /><IconButton n="underline" label="Underline" size={19} onClick={() => cmd('underline')} /><IconButton n="list" label="List" size={19} onClick={() => cmd('insertUnorderedList')} />
        <IconButton n="link" label="Add a link" size={19} onClick={() => { const s = getSelection(); setLinking(s.rangeCount && ed.current.contains(s.anchorNode) ? s.getRangeAt(0).cloneRange() : (() => { const r = document.createRange(); r.setStart(ed.current.firstChild || ed.current, 0); r.collapse(true); return r; })()); }} /><IconButton n="image" label="Add a picture in the text" size={19} onClick={() => pic.current.click()} /><IconButton className="desk" n="clip" label="Attach files" size={19} onClick={() => pick.current.click()} /></span>
      <IconButton n="trash" label="Delete draft" size={20} onClick={discard} /></footer>
    <input ref={pick} type="file" multiple hidden onChange={(e) => { attach([...e.target.files]); e.target.value = ''; }} /><input ref={pic} type="file" accept="image/*" hidden onChange={(e) => { picture(e.target.files[0]); e.target.value = ''; }} />
    {drag && <div className="dropnote">Drop to attach</div>}
  </section>;
}
