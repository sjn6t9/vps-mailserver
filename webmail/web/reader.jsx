import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { api } from './api.js';
import { Avatar, Icon, IconButton, Menu, PhotoButton, bytes, useApp, when, who } from './ui.jsx';
import { clean, textToHtml } from './html.js';

const origin = window.__FONTS ?? location.origin;
function Body({ m }) {
  const { settings } = useApp(); const [images, setImages] = useState(!!settings.images); const ref = useRef(); const [h, setH] = useState(60);
  const c = useMemo(() => (m.html ? clean(m.html, images) : { html: `<body>${textToHtml(m.text)}</body>`, blocked: 0 }), [m, images]);
  const doc = useMemo(() => `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><style>@font-face{font-family:"Instrument Sans Variable";src:url(${origin}/sans.woff2) format("woff2");font-weight:400 700}@font-face{font-family:"Noto Sans Bengali Variable";src:url(${origin}/bengali.woff2) format("woff2");font-weight:100 900;unicode-range:U+0951-0952,U+0964-0965,U+0980-09FE,U+200C-200D}html{overflow-x:auto;overflow-y:hidden}body{margin:0;padding:2px;font:16px/1.6 "Instrument Sans Variable",-apple-system,"Segoe UI","Noto Sans Bengali Variable",sans-serif;color:#12162b;background:#fff;overflow-wrap:break-word}img{max-width:100%;height:auto}a{color:#2f49d8}blockquote{margin:0 0 0 2px;padding-left:14px;border-left:2px solid #c3cbe8}pre{white-space:pre-wrap}body>:first-child,body>div:first-child>:first-child{margin-top:0}</style>${c.css || ''}</head>${c.html}</html>`, [c]);
  useLayoutEffect(() => {
    const f = ref.current; let ro;
    const fit = () => { const d = f.contentDocument; if (!d?.body) return; setH(Math.min(20000, Math.max(40, Math.ceil(Math.max(d.body.scrollHeight, d.body.getBoundingClientRect().height)) + 6))); };
    const ready = () => { fit(); const d = f.contentDocument; if (!d?.body) return; ro = new ResizeObserver(fit); ro.observe(d.body); d.querySelectorAll('img').forEach((i) => i.addEventListener('load', fit)); d.addEventListener('keydown', (e) => { if (e.key === 'Escape') dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); }); };
    f.addEventListener('load', ready); f.srcdoc = doc; return () => { f.removeEventListener('load', ready); ro?.disconnect(); };
  }, [doc]);
  return <>{c.blocked > 0 && <p className="notice"><Icon n="image" size={18} /><span>Pictures from the internet are hidden, because they can tell the sender you opened this.</span><button type="button" className="btn quiet" onClick={() => setImages(true)}>Show pictures</button></p>}
    <iframe ref={ref} className="mailbody" title="Message" sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox" style={{ height: h }} /></>;
}

function Person({ p, size = 40 }) {
  const { photos, setPhoto, compose, search, toast } = useApp();
  return <Menu align="left" button={(b) => <button type="button" className="face" aria-label={`About ${who(p)}`} {...b}><Avatar email={p.email} name={p.name} size={size} /></button>}>
    <div className="card" onClick={(e) => e.target.closest('.pic') && e.stopPropagation()}><Avatar email={p.email} name={p.name} size={72} /><b>{who(p)}</b><small>{p.email}</small>
      <button type="button" onClick={() => compose([p])}><Icon n="drafts" size={19} />Write to them</button><button type="button" onClick={() => search(`from:${p.email}`)}><Icon n="search" size={19} />Find their mail</button>
      <span className="pic"><PhotoButton email={p.email} className=""><Icon n="camera" size={19} />{photos[p.email] ? 'Change picture' : 'Add a picture'}</PhotoButton></span>
      {photos[p.email] && <button type="button" onClick={() => setPhoto(p.email, null).then(() => toast('Picture removed'))}><Icon n="trash" size={19} />Remove picture</button>}</div></Menu>;
}

function Message({ row, open: first, last, onReply }) {
  const { act, toast, accounts } = useApp(); const [open, setOpen] = useState(first); const [m, setM] = useState(null); const [err, setErr] = useState(''); const [details, setDetails] = useState(false); const [starred, setStarred] = useState(row.starred);
  const load = () => { setErr(''); api.get('message', { acc: row.acc, path: row.path, uid: row.uid }).then(setM).catch((e) => setErr(e.message)); };
  useEffect(() => { if (open && !m) load(); }, [open]);
  const mine = accounts.find((a) => a.email === row.from.email); const files = m?.files.filter((f) => !f.inline || !m.html) || [];
  const names = (l) => l.map((p) => (accounts.some((a) => a.email === p.email) ? 'me' : p.name || p.email)).join(', ');
  return <article className={`msg ${open ? 'open' : ''}`}><header onClick={(e) => { if (!last && !e.target.closest('button,.pop,a')) setOpen(!open); }}>
    <Person p={mine ? { ...row.from, name: mine.name || row.from.name } : row.from} />
    <div className="meta"><b>{who(row.from)}</b>{open ? <button type="button" className="to" onClick={() => setDetails(!details)} aria-expanded={details}>to {names(m?.to || row.to) || 'undisclosed recipients'}<Icon n="down" size={14} /></button> : <span className="snip">{row.snippet}</span>}</div>
    <time>{when(row.date, open)}</time>
    {open && <span className="acts"><IconButton n="starred" fill={starred} className={starred ? 'gold' : ''} label={starred ? 'Remove star' : 'Star'} size={20} onClick={() => { setStarred(!starred); act([row], starred ? 'unstar' : 'star', { quiet: true }); }} /><IconButton n="reply" label="Reply" size={20} disabled={!m} onClick={() => onReply('reply', m)} />
      <Menu button={(b) => <IconButton n="more" label="More" size={20} {...b} />}><button type="button" disabled={!m} onClick={() => onReply('all', m)}><Icon n="replyall" size={19} />Reply to all</button><button type="button" disabled={!m} onClick={() => onReply('forward', m)}><Icon n="forward" size={19} />Forward</button><button type="button" onClick={() => act([row], 'unread')}><Icon n="unread" size={19} />Mark as unread</button><button type="button" onClick={() => act([row], 'trash')}><Icon n="trash" size={19} />Delete this message</button><a href={api.sourceUrl(row)} download><Icon n="save" size={19} />Download original</a></Menu></span>}
  </header>
    {open && <div className="inside">{details && m && <dl className="details">{[['From', [m.from]], ['Reply to', m.replyTo.filter((p) => p.email !== m.from.email)], ['To', m.to], ['Cc', m.cc], ['Bcc', m.bcc]].filter(([, l]) => l.length).map(([k, l]) => <div key={k}><dt>{k}</dt><dd>{l.map((p) => (p.name ? `${p.name} <${p.email}>` : p.email)).join(', ')}</dd></div>)}<div><dt>Date</dt><dd>{when(m.date || row.date, true)}</dd></div></dl>}
      {err ? <p className="notice">{err}<button type="button" className="btn quiet" onClick={load}>Try again</button></p> : m ? <Body m={m} /> : <div className="ghost"><i /><i /><i /></div>}
      {files.length > 0 && <><h3>{files.length === 1 ? '1 attachment' : `${files.length} attachments`}</h3><ul className="attach">{files.map((f) => { const img = /^image\/(png|jpeg|gif|webp)$/.test(f.type); const see = img || f.type === 'application/pdf'; const ext = (f.name.split('.').pop() || '').slice(0, 4).toUpperCase();
        return <li key={f.i}><a href={api.fileUrl(row, f.i, see)} target="_blank" rel="noopener" className="prev">{img ? <img src={api.fileUrl(row, f.i, true)} alt="" loading="lazy" /> : <span className={`ext x${ext.toLowerCase()}`}>{ext || 'FILE'}</span>}</a><div><b title={f.name}>{f.name}</b><small>{bytes(f.size)}</small></div><a className="ib" href={api.fileUrl(row, f.i)} download={f.name} aria-label={`Download ${f.name}`} title="Download"><Icon n="save" size={20} /></a></li>; })}</ul></>}
      {m?.unsubscribe && <p className="unsub">This looks like a mailing list. <a href={m.unsubscribe} target="_blank" rel="noopener noreferrer">Unsubscribe</a></p>}
      {last && m && <div className="answer"><button type="button" className="btn" onClick={() => onReply('reply', m)}><Icon n="reply" size={18} />Reply</button>{m.to.length + m.cc.length > 1 && <button type="button" className="btn" onClick={() => onReply('all', m)}><Icon n="replyall" size={18} />Reply to all</button>}<button type="button" className="btn" onClick={() => onReply('forward', m)}><Icon n="forward" size={18} />Forward</button></div>}</div>}
  </article>;
}

export function Reader({ group, onClose, onReply, folder }) {
  const { act, accounts, folderList } = useApp(); const head = group.items[0]; const [list, setList] = useState([head]);
  useEffect(() => { let on = true; api.get('thread', { acc: head.acc, path: head.path, uid: head.uid }).then((r) => on && setList(r.messages)).catch(() => {}); return () => { on = false; }; }, [head.acc, head.path, head.uid]);
  const acc = accounts.find((a) => a.id === head.acc); const own = (folderList[head.acc] || []).filter((f) => f.path !== head.path && !['drafts', 'sent', 'all'].includes(f.role));
  const gone = ['trash', 'junk'].includes(folder); const back = gone || folder === 'archive';
  return <div className="reader"><div className="bar"><IconButton n="back" label="Back to the list" onClick={onClose} className="backb" />
    {back ? <button type="button" className="btn quiet" onClick={() => act(group.items, 'inbox')}><Icon n="inbox" size={19} />Move to Inbox</button> : <IconButton n="archive" label="Archive" onClick={() => act(group.items, 'archive')} />}
    {folder !== 'junk' && <IconButton n="junk" label="Report spam" onClick={() => act(group.items, 'spam')} />}
    <IconButton n="trash" label={gone ? 'Delete for good' : 'Delete'} onClick={() => act(group.items, gone ? 'delete' : 'trash')} /><IconButton n="unread" label="Mark as unread" onClick={() => act(group.items, 'unread')} />
    <Menu align="left" button={(b) => <IconButton n="folder" label="Move to a folder" {...b} />}><p>Move to</p>{own.map((f) => <button type="button" key={f.path} onClick={() => act(group.items, 'move', { target: f.path, name: LABEL[f.role] || f.name })}><Icon n={f.role || 'folder'} size={19} />{LABEL[f.role] || f.name}</button>)}</Menu></div>
    <div className="scroll" key={`${head.acc}/${head.path}/${head.uid}`}><h1>{head.subject || 'No subject'}</h1>{acc && <p className="where"><i style={{ background: acc.color }} />{acc.email}</p>}
      {list.map((m, i) => <Message key={`${m.path}/${m.uid}`} row={m} open={i === list.length - 1 || !m.seen || (m.uid === head.uid && m.path === head.path)} last={i === list.length - 1} onReply={onReply} />)}</div></div>;
}
export const LABEL = { inbox: 'Inbox', starred: 'Starred', sent: 'Sent', drafts: 'Drafts', archive: 'Archive', junk: 'Spam', trash: 'Trash', all: 'All mail' };
