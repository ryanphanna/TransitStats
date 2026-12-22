// The story's own clock: it stops while a finger is held on the screen, so every moving part (the
// train and seasons, the dots, the station reveal, the cuts between screens, the progress bar's
// timer) freezes together and carries on from the same moment on release.
let heldAt = 0, offset = 0;
const timers = new Set();
export const now = () => (heldAt || performance.now()) - offset;
const arm = t => { if (!heldAt) t.id = setTimeout(() => { timers.delete(t); t.fn(); }, Math.max(0, t.due - now())); };
/** setTimeout on the story's clock. Returns a handle for cancel(). */
export function after(fn, ms) { const t = { fn, due: now() + ms, id: 0 }; timers.add(t); arm(t); return t; }
export function cancel(t) { if (!t) return; clearTimeout(t.id); timers.delete(t); }
export const isHeld = () => !!heldAt;
export function hold() { if (heldAt) return; heldAt = performance.now(); timers.forEach(t => clearTimeout(t.id)); }
export function release() { if (!heldAt) return; offset += performance.now() - heldAt; heldAt = 0; timers.forEach(arm); }
