import { createContext, useContext, useEffect, useRef, useState } from 'react';
import { api } from './api.js';
import { useSheet } from './motion.js';

const P = {
  menu: 'M4 7h16M4 12h16M4 17h16', search: 'M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM20 20l-4-4', x: 'M6 6l12 12M18 6 6 18', back: 'M19 12H5M11 6l-6 6 6 6', plus: 'M12 5v14M5 12h14',
  inbox: 'M4 13.500 6.500 5h11L20 13.500V18a1.500 1.500 0 0 1-1.500 1.500h-13A1.500 1.500 0 0 1 4 18zM4 13.500h4.500l1.500 2.500h4l1.500-2.500H20', starred: 'm12 4 2.500 5.200 5.700.8-4.100 4 1 5.700-5.100-2.700-5.100 2.700 1-5.700-4.100-4 5.700-.8z',
  sent: 'M20.500 3.500 10 14M20.500 3.500l-6.500 17-4-6.500-6.500-4z', drafts: 'M5 19.500h14M7 15.500l.6-3L16 4l3 3-8.500 8.400z', archive: 'M4 5h16v4H4zM5.500 9v9.500A1.500 1.500 0 0 0 7 20h10a1.500 1.500 0 0 0 1.500-1.500V9M10 13h4', junk: 'M8.500 4h7L20 8.500v7L15.500 20h-7L4 15.500v-7zM12 8v5M12 16.200v.1', trash: 'M5 7h14M9.500 7V4.500h5V7M7 7l.8 12.500h8.400L17 7M10.500 11v5M13.500 11v5',
  folder: 'M4 6.500A1.500 1.500 0 0 1 5.500 5H10l2 2.500h6.500A1.500 1.500 0 0 1 20 9v8.500a1.500 1.500 0 0 1-1.500 1.500h-13A1.500 1.500 0 0 1 4 17.500z', reply: 'M10 6 4 12l6 6M4 12h9a7 7 0 0 1 7 7', replyall: 'M12 6l-6 6 6 6M7 6l-6 6 6 6M6 12h9a7 7 0 0 1 7 7', forward: 'm14 6 6 6-6 6M20 12h-9a7 7 0 0 0-7 7',
  clip: 'm19.500 11.500-7.800 7.800a5 5 0 0 1-7-7l8.200-8.300a3.300 3.300 0 0 1 4.700 4.700l-8.200 8.200a1.600 1.600 0 0 1-2.300-2.300l7.500-7.500', check: 'm5 12.500 4.500 4.500L19 7.500', more: 'M12 5.500v.1M12 12v.1M12 18.500v.1', settings: 'M4 7h9M17 7h3M4 17h3M11 17h9M15 9.500a2.500 2.500 0 1 0 0-5 2.500 2.500 0 0 0 0 5zM9 19.500a2.500 2.500 0 1 0 0-5 2.500 2.500 0 0 0 0 5z',
  read: 'M4 10l8-6 8 6v8.500A1.500 1.500 0 0 1 18.500 20h-13A1.500 1.500 0 0 1 4 18.500zM4 10l8 5.500L20 10', unread: 'M5.500 5.500h13A1.500 1.500 0 0 1 20 7v10a1.500 1.500 0 0 1-1.500 1.500h-13A1.500 1.500 0 0 1 4 17V7a1.500 1.500 0 0 1 1.500-1.500zM4.500 7l7.500 6 7.500-6', down: 'm6 9 6 6 6-6', camera: 'M4 8.500A1.500 1.500 0 0 1 5.500 7H8l1.500-2.500h5L16 7h2.500A1.500 1.500 0 0 1 20 8.500v9a1.500 1.500 0 0 1-1.500 1.500h-13A1.500 1.500 0 0 1 4 17.500zM12 16a3 3 0 1 0 0-6 3 3 0 0 0 0 6z',
  bold: 'M7.500 5h5.200a3.300 3.300 0 0 1 0 6.700H7.500zM7.500 11.700h6a3.600 3.600 0 0 1 0 7.300h-6z', italic: 'M10 5h7M7 19h7M14 5l-4 14', underline: 'M7 5v6.500a5 5 0 0 0 10 0V5M6 20h12', list: 'M9 7h11M9 12h11M9 17h11M4.500 7v.1M4.500 12v.1M4.500 17v.1', link: 'M10 14a4 4 0 0 0 6 .4l3-3a4 4 0 0 0-5.700-5.700L12 7M14 10a4 4 0 0 0-6-.4l-3 3a4 4 0 0 0 5.700 5.700L12 17', image: 'M5.500 5h13A1.500 1.500 0 0 1 20 6.500v11a1.500 1.500 0 0 1-1.500 1.500h-13A1.500 1.500 0 0 1 4 17.500v-11A1.500 1.500 0 0 1 5.500 5zM4.500 17l4.500-5 3.500 3.500 2.500-2.500 4.500 4.500M15 9.500v.1',
  expand: 'M14 5h5v5M10 19H5v-5M19 5l-6 6M5 19l6-6', minimise: 'M5 18h14', signout: 'M10 5H6.500A1.500 1.500 0 0 0 5 6.500v11A1.500 1.500 0 0 0 6.500 19H10M14 8l4 4-4 4M18 12H9', refresh: 'M19 8a7.500 7.500 0 1 0 .5 5M19.500 4v4.500H15', print: 'M7 9V4.500h10V9M7 16.500H5.500A1.500 1.500 0 0 1 4 15v-4.500A1.500 1.500 0 0 1 5.500 9h13a1.500 1.500 0 0 1 1.500 1.500V15a1.500 1.500 0 0 1-1.500 1.500H17M7 14h10v5.500H7z', save: 'M12 4v11M7.500 11 12 15.500 16.500 11M5 19.500h14', all: 'M4 12.500 12 17l8-4.500M4 8.500 12 4l8 4.500-8 4.500z',
};
export const Icon = ({ n, size = 22, fill }) => <svg className="ic" width={size} height={size} viewBox="0 0 24 24" fill={fill ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth={n === 'more' ? 2.6 : 1.7} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={P[n]} /></svg>;
export const IconButton = ({ n, label, fill, size, className = '', ...p }) => <button type="button" className={`ib ${className}`} aria-label={label} title={label} {...p}><Icon n={n} fill={fill} size={size} /></button>;

export const Ctx = createContext(null);
export const useApp = () => useContext(Ctx);

// ---------- pictures ----------
const LETTER = ['#4256d0', '#0b7a48', '#0e7c8a', '#b3432b', '#7a45c9', '#946008', '#b82c67', '#3d6673', '#5a7a12', '#8a4b2d'];
const hue = (s) => LETTER[[...(s || '?')].reduce((a, c) => (a * 31 + c.codePointAt(0)) >>> 0, 7) % LETTER.length];
const firstLetter = (name, email) => { const w = (name || email || '?').replace(/^[^\p{L}\p{N}]+/u, ''); return ([...w][0] || '?').toUpperCase(); };
export function Avatar({ email = '', name, size = 40, color, badge }) {
  const { photos } = useApp(); const v = photos[email];
  return <span className="av" style={{ width: size, height: size, fontSize: size * 0.43, background: v ? 'transparent' : color || hue(email || name) }}>
    {v ? <img src={api.photoUrl(email, v)} alt="" /> : firstLetter(name, email)}
    {badge && <i style={{ background: badge }} />}
  </span>;
}
// Crops to a square and shrinks the picture before it is sent.
export async function squarePhoto(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image(); img.src = url; await img.decode();
    const s = Math.min(img.naturalWidth, img.naturalHeight), c = document.createElement('canvas'); c.width = c.height = 400;
    const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, 400, 400); g.imageSmoothingQuality = 'high';
    g.drawImage(img, (img.naturalWidth - s) / 2, (img.naturalHeight - s) / 2, s, s, 0, 0, 400, 400);
    return await new Promise((ok) => c.toBlob(ok, 'image/jpeg', 0.9));
  } catch { throw new Error('This picture could not be opened. Choose a JPG or PNG.'); } finally { URL.revokeObjectURL(url); }
}
export function PhotoButton({ email, children, className = 'btn quiet' }) {
  const { setPhoto, toast } = useApp(); const ref = useRef();
  return <><button type="button" className={className} onClick={() => ref.current.click()}>{children}</button>
    <input ref={ref} type="file" accept="image/*" hidden onChange={async (e) => { const f = e.target.files[0]; e.target.value = ''; if (!f) return; try { await setPhoto(email, await squarePhoto(f)); toast('Picture saved'); } catch (x) { toast(x.message); } }} /></>;
}

// ---------- pop-ups ----------
export function useEscape(fn) {
  useEffect(() => { const k = (e) => { if (e.key === 'Escape') { e.stopPropagation(); fn(); } }; addEventListener('keydown', k); return () => removeEventListener('keydown', k); }, [fn]);
}
export function Menu({ button, children, align = 'right' }) {
  const [open, setOpen] = useState(false); const ref = useRef();
  useEffect(() => { if (!open) return; const f = (e) => { if (!ref.current?.contains(e.target)) setOpen(false); }; const k = (e) => e.key === 'Escape' && setOpen(false); addEventListener('pointerdown', f); addEventListener('keydown', k); return () => { removeEventListener('pointerdown', f); removeEventListener('keydown', k); }; }, [open]);
  return <span className="menu" ref={ref}>{button({ onClick: (e) => { e.stopPropagation(); setOpen(!open); }, 'aria-expanded': open })}
    {open && <div className={`pop ${align}`} onClick={(e) => { e.stopPropagation(); if (e.target.closest('button,a')) setOpen(false); }}>{children}</div>}</span>;
}
export function Sheet({ title, onClose, children, wide }) {
  const ref = useRef(); const { close, grab } = useSheet(ref, onClose); useEscape(close); useEffect(() => { const was = document.activeElement; ref.current.focus(); return () => was?.focus?.(); }, []);
  return <div className="veil" onPointerDown={(e) => e.target === e.currentTarget && close()}><section className={`dialog ${wide ? 'wide' : ''}`} role="dialog" aria-modal="true" aria-label={title} tabIndex={-1} ref={ref}>
    <header className="grab" onPointerDown={grab}><h2>{title}</h2><IconButton n="x" label="Close" onClick={close} /></header><div className="body">{children}</div></section></div>;
}

// ---------- words ----------
export const who = (p) => p?.name || p?.email || '';
export const bytes = (n) => (n < 1024 ? `${n} B` : n < 1048576 ? `${Math.round(n / 1024)} KB` : `${(n / 1048576).toFixed(1)} MB`);
export function when(t, long) {
  const d = new Date(t), now = new Date(); const time = d.toLocaleTimeString('en-GB', { hour: 'numeric', minute: '2-digit', hour12: true }).toUpperCase().replace(/^0/, '');
  if (long) return `${d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: d.getFullYear() === now.getFullYear() ? undefined : 'numeric' })}, ${time}`;
  if (d.toDateString() === now.toDateString()) return time;
  return d.toLocaleDateString('en-GB', d.getFullYear() === now.getFullYear() ? { day: 'numeric', month: 'short' } : { day: '2-digit', month: '2-digit', year: '2-digit' });
}
