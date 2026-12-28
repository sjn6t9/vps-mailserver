// Mail from outside is never trusted: it is cleaned here and then shown in a frame that cannot run scripts.
import DOMPurify from 'dompurify';
const REMOTE = /url\(\s*(['"]?)\s*(?:https?:)?\/\/[^)]*\)/gi;
let blocked = 0, allow = false;
DOMPurify.addHook('afterSanitizeAttributes', (n) => {
  if (n.tagName === 'A') { if (n.getAttribute('href')) { n.setAttribute('target', '_blank'); n.setAttribute('rel', 'noopener noreferrer'); } }
  if (allow) return;
  for (const a of ['src', 'background', 'poster']) { const v = n.getAttribute?.(a); if (v && /^\s*(https?:)?\/\//i.test(v)) { n.removeAttribute(a); blocked++; } }
  if (n.getAttribute?.('srcset')) { n.removeAttribute('srcset'); blocked++; }
  const st = n.getAttribute?.('style'); if (st && REMOTE.test(st)) { n.setAttribute('style', st.replace(REMOTE, 'none')); blocked++; }
  REMOTE.lastIndex = 0;
});
const BASE = { FORBID_TAGS: ['form', 'input', 'button', 'textarea', 'select', 'iframe', 'object', 'embed', 'meta', 'base', 'link', 'svg', 'math', 'audio', 'video'], FORBID_ATTR: ['autofocus'], ALLOW_DATA_ATTR: false };
export function clean(html, images) {
  blocked = 0; allow = images;
  let out = DOMPurify.sanitize(html, { ...BASE, WHOLE_DOCUMENT: true });
  if (!images) out = out.replace(/<style[^>]*>[\s\S]*?<\/style>/gi, (s) => s.replace(REMOTE, () => { blocked++; return 'none'; }).replace(/@import[^;]+;?/gi, ''));
  allow = false;
  const d = new DOMParser().parseFromString(out, 'text/html'); const css = [...d.querySelectorAll('style')].map((x) => { x.remove(); return x.outerHTML; }).join('');
  const b = d.body.cloneNode(false); b.innerHTML = d.body.innerHTML; // keeps the background colour set on the body
  return { css, html: b.outerHTML, blocked };
}
// For text that goes into the editor: no page styles, so it cannot restyle the app.
export const cleanFragment = (html) => { allow = true; const r = DOMPurify.sanitize(html, { ...BASE, FORBID_TAGS: [...BASE.FORBID_TAGS, 'style', 'title'], FORBID_ATTR: ['autofocus', 'class', 'id'], ADD_ATTR: ['data-sig'] }); allow = false; return r; };
export const escape = (t) => String(t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
export const textToHtml = (t) => escape(t).replace(/\bhttps?:\/\/[^\s<]+[^\s<.,;:!?)'"\]]/g, (u) => `<a href="${u}" target="_blank" rel="noopener noreferrer">${u}</a>`).replace(/\n/g, '<br>');
