// The summary screen's fallback: when any top route has no map line, the ranked routes show as a list
// instead, so the screen never claims routes it can't draw (and a missing line never drops a route).
import { badgeText } from './shapes.js';

const tagOf = key => /^[A-Za-z]/.test(key) && key.length > 4 ? key.split(/\s+/).map(w => w[0]).join('').toUpperCase() : key;

/** Fills the summary's picture area with the ranked list. Returns false when the map can be drawn instead. */
export function drawSummaryList(model) {
    const rows = model.top5;
    if (!rows.length || rows.every(r => r.hasShape)) return false;
    const pic = document.querySelector('.s4 .pic');
    const u = n => `calc(var(--u) * ${n})`;
    const list = document.createElement('ol');
    Object.assign(list.style, { position: 'absolute', left: u(6), right: u(6), bottom: 0, margin: 0, padding: 0, listStyle: 'none', color: '#fff' });
    rows.forEach((r, i) => {
        const li = document.createElement('li');
        Object.assign(li.style, { display: 'grid', gridTemplateColumns: r.key ? `${u(13.3)} 1fr auto` : '1fr auto', alignItems: 'center', gap: u(3.3), height: u(11.7),
            borderTop: i ? '1px solid rgba(255,255,255,.16)' : 'none', fontWeight: 700, fontSize: u(4.7) });
        const badge = document.createElement('span');
        badge.textContent = tagOf(r.key);
        Object.assign(badge.style, { display: 'flex', alignItems: 'center', justifyContent: 'center', height: u(7.5), borderRadius: u(1.6),
            background: r.color, color: badgeText(r.color), fontWeight: 800, fontSize: u(3.9), overflow: 'hidden', whiteSpace: 'nowrap' });
        const name = document.createElement('span');
        name.textContent = r.name;
        Object.assign(name.style, { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' });
        const count = document.createElement('span');
        count.textContent = String(r.count);
        Object.assign(count.style, { fontVariantNumeric: 'tabular-nums', opacity: .8 });
        li.append(...(r.key ? [badge] : []), name, count);
        list.append(li);
    });
    pic.querySelector('#echo').replaceChildren();
    pic.append(list);
    return true;
}
