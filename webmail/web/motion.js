// Motion that can be grabbed, thrown and turned round at any moment.
// A spring always starts from where the thing is on screen now, at the speed it already has.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef } from 'react';

export const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
export const phone = () => matchMedia('(max-width: 760px)').matches;

export class Spring {
  constructor(x, draw) { this.x = x; this.v = 0; this.to_ = x; this.draw = draw; this.raf = 0; }
  // damping 1 settles without overshoot; response is how quickly it gets there, in seconds
  to(target, { v = this.v, damping = 1, response = 0.36, done } = {}) {
    this.to_ = target; this.v = v; this.k = (2 * Math.PI / response) ** 2; this.c = 4 * Math.PI * damping / response; this.done = done;
    if (calm()) { this.stop(); this.v = 0; this.x = target; this.draw(target); done?.(); return; }
    if (!this.raf) { this.t = performance.now(); this.raf = requestAnimationFrame(this.step); }
  }
  step = (now) => {
    let dt = Math.min(0.064, (now - this.t) / 1000); this.t = now;
    while (dt > 0) { const h = Math.min(dt, 0.004); this.v += (-this.k * (this.x - this.to_) - this.c * this.v) * h; this.x += this.v * h; dt -= h; }
    if (Math.abs(this.x - this.to_) < 0.4 && Math.abs(this.v) < 12) { this.raf = 0; this.x = this.to_; this.v = 0; this.draw(this.x); const d = this.done; this.done = null; d?.(); return; }
    this.draw(this.x); this.raf = requestAnimationFrame(this.step);
  };
  stop() { cancelAnimationFrame(this.raf); this.raf = 0; this.done = null; }
  set(x) { this.stop(); this.x = x; this.draw(x); }
}
// Where a flick would come to rest, as scrolling does.
export const project = (v, rate = 0.99) => (v / 1000) * rate / (1 - rate);
export const rubber = (over, size) => (over * size * 0.55) / (size + 0.55 * Math.abs(over));

// Follows one finger. It waits 10 px to be sure of the direction, then tracks 1:1 from there.
export function follow(e, { axis, start, move, end, reject }) {
  const el = e.currentTarget; const id = e.pointerId; const x0 = e.clientX, y0 = e.clientY; let on = false, base = 0; let log = [];
  const pos = (ev) => (axis === 'x' ? ev.clientX : ev.clientY);
  const off = () => { el.removeEventListener('pointermove', mv); el.removeEventListener('pointerup', up); el.removeEventListener('pointercancel', cancel); };
  const mv = (ev) => {
    if (ev.pointerId !== id) return; const dx = ev.clientX - x0, dy = ev.clientY - y0;
    if (!on) {
      const [a, b] = axis === 'x' ? [dx, dy] : [dy, dx]; if (Math.abs(a) < 10 && Math.abs(b) < 10) return;
      if (Math.abs(b) > Math.abs(a) || start?.(a) === false) { off(); reject?.(); return; }
      on = true; base = pos(ev); try { el.setPointerCapture(id); } catch {} log = [];
    }
    log.push([ev.timeStamp, pos(ev)]); while (log.length > 2 && ev.timeStamp - log[0][0] > 90) log.shift(); move(pos(ev) - base);
  };
  const speed = (t) => { const a = log[0], b = log[log.length - 1]; return !a || b[0] === a[0] || t - b[0] > 80 ? 0 : ((b[1] - a[1]) / (b[0] - a[0])) * 1000; };
  const up = (ev) => { if (ev.pointerId !== id) return; off(); if (on) end(pos(ev) - base, speed(ev.timeStamp)); else reject?.(); };
  const cancel = (ev) => { if (ev.pointerId !== id) return; off(); if (on) end(0, 0, true); else reject?.(); };
  el.addEventListener('pointermove', mv); el.addEventListener('pointerup', up); el.addEventListener('pointercancel', cancel);
}

// A sheet that rises from the bottom on a phone and can be pulled down to close.
export function useSheet(ref, onClosed) {
  const last = useRef(onClosed); last.current = onClosed; const leaving = useRef(false);
  const s = useMemo(() => new Spring(0, (y) => { const el = ref.current; if (!el) return; el.style.transform = y ? `translate3d(0,${y}px,0)` : ''; const veil = el.closest('.veil'); if (veil) veil.style.setProperty('--dim', Math.max(0, Math.min(1, 1 - y / (el.offsetHeight || 1)))); }), []);
  useLayoutEffect(() => { if (phone() && !calm()) { s.set(ref.current.offsetHeight); s.to(0, { v: 0, response: 0.38 }); } return () => s.stop(); }, []);
  const leave = useCallback((then, v = 0) => { if (leaving.current) return; if (!phone() || !ref.current) { then(); return; } leaving.current = true; s.to(ref.current.offsetHeight + 40, { v, response: 0.3, done: () => { leaving.current = false; then(); } }); }, []);
  const close = useCallback(() => leave(() => last.current()), []);
  const grab = useCallback((e) => {
    if (!phone() || e.button > 0 || e.target.closest('button,input,a')) return; const from = s.x; const h = ref.current.offsetHeight;
    if (leaving.current) leaving.current = false; s.stop(); // caught on its way out: it stays with the finger
    follow(e, { axis: 'y', move: (d) => { const y = from + d; s.set(y < 0 ? rubber(y, h) : y); }, end: (d, v, cut) => (!cut && s.x + project(v, 0.995) > h * 0.45 ? leave(() => last.current(), v) : s.to(0, { v, damping: v ? 0.85 : 1, response: 0.34 })), reject: () => s.to(0) });
  }, []);
  return { close, leave, grab };
}

// The side menu on a phone.
export function useDrawer(ref, open, setOpen) {
  const w = () => ref.current?.offsetWidth || 320;
  const s = useMemo(() => new Spring(-1000, (x) => { const el = ref.current; if (!el) return; const k = Math.max(0, Math.min(1, 1 + x / w())); el.style.transform = `translate3d(${x}px,0,0)`; el.style.visibility = k > 0 ? 'visible' : 'hidden'; const sh = el.previousElementSibling; sh.style.opacity = k; sh.style.pointerEvents = k > 0.02 ? 'auto' : 'none'; }), []);
  const thrown = useRef(null);
  useEffect(() => {
    const fit = () => { if (phone()) s.set(open ? 0 : -w()); else { s.stop(); ref.current.removeAttribute('style'); ref.current.previousElementSibling.removeAttribute('style'); } };
    if (!phone()) { fit(); } else { if (s.x < -w()) s.set(-w()); s.to(open ? 0 : -w(), { v: thrown.current ?? s.v, response: 0.34 }); thrown.current = null; }
    addEventListener('resize', fit); return () => removeEventListener('resize', fit);
  }, [open]);
  return useCallback((e) => {
    if (!phone() || e.pointerType === 'mouse') return; const from = Math.min(0, s.x);
    follow(e, { axis: 'x', start: () => { s.stop(); }, move: (d) => { const x = from + d; s.set(x > 0 ? rubber(x, w()) * 0.35 : x); }, end: (d, v, cut) => { if (!cut && s.x + project(v, 0.995) < -w() / 2) { thrown.current = v; setOpen(false); } else s.to(0, { v, response: 0.34 }); } });
  }, []);
}
