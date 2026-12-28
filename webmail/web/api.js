// Every call to the server goes through here.
export class ApiError extends Error { constructor(m, status, code) { super(m); this.status = status; this.code = code; } }
let onSignOut = () => {};
export const setSignOut = (f) => { onSignOut = f; };
async function call(method, url, body, raw) {
  let r;
  try { r = await fetch(url, { method, headers: { 'X-SJN-Mail': '1', ...(body && !raw ? { 'Content-Type': 'application/json' } : {}) }, body: body ? (raw ? body : JSON.stringify(body)) : undefined }); }
  catch { throw new ApiError('No connection. Check the internet and try again.', 0); }
  const j = await r.json().catch(() => ({}));
  if (!r.ok) { if (j.code === 'signin') onSignOut(); throw new ApiError(j.error || 'Something went wrong. Try again.', r.status, j.code); }
  return j;
}
const qs = (o) => new URLSearchParams(Object.entries(o).filter(([, v]) => v !== undefined && v !== '')).toString();
export const api = {
  get: (path, params) => call('GET', `/api/${path}${params ? '?' + qs(params) : ''}`),
  post: (path, body = {}) => call('POST', `/api/${path}`, body),
  photo: (email, blob) => call('POST', `/api/photo?${qs({ email })}`, blob || new Blob([]), true),
  photoUrl: (email, v) => `/api/photo?${qs({ email, v })}`,
  fileUrl: (m, i, inline) => `/api/attachment?${qs({ acc: m.acc, path: m.path, uid: m.uid, i, inline: inline ? 1 : '' })}`,
  sourceUrl: (m) => `/api/source?${qs({ acc: m.acc, path: m.path, uid: m.uid })}`,
  upload: (file, onProgress) => new Promise((ok, no) => {
    const x = new XMLHttpRequest(); x.open('POST', `/api/upload?${qs({ name: file.name, type: file.type })}`); x.setRequestHeader('X-SJN-Mail', '1');
    x.upload.onprogress = (e) => e.lengthComputable && onProgress(e.loaded / e.total);
    x.onload = () => { let j = {}; try { j = JSON.parse(x.responseText); } catch {} x.status === 200 ? ok(j) : no(new ApiError(j.error || 'The file could not be attached', x.status)); };
    x.onerror = () => no(new ApiError('The file could not be attached. Check the internet.', 0)); x.send(file);
  }),
};
