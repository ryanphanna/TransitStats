import { ctx } from './ctx.js';

// The settings panel on the end screen. It slides up from the bottom; a tap outside it, a swipe down or Escape
// puts it away.
const SHEET_BG = '#203432';   // as in pass.css; the strip behind the phone's toolbar takes it too
export function endSheet(button) {
    const sheet = document.getElementById('endSheet'), panel = document.getElementById('sheetPanel');
    for (const type of ['pointerdown', 'pointerup', 'click']) sheet.addEventListener(type, e => e.stopPropagation());
    const show = open => {
        if (open === sheet.classList.contains('open')) return;
        panel.style.removeProperty('--drag'); panel.classList.remove('dragging');
        sheet.classList.toggle('open', open); sheet.inert = !open; button.setAttribute('aria-expanded', String(open));
        if (open) ctx.phone.style.setProperty('--edgeBottom', SHEET_BG); else { ctx.phone.style.removeProperty('--edgeBottom'); button.focus({ preventScroll: true }); }
    };
    button.addEventListener('click', () => show(true));
    sheet.addEventListener('click', e => { if (e.target === sheet) show(false); });
    // Capture phase: with the panel up, no key reaches the story behind it.
    addEventListener('keydown', e => {
        if (!sheet.classList.contains('open')) return;
        if (e.key === 'Escape') show(false);
        if (e.key.startsWith('Arrow')) e.stopImmediatePropagation();
    }, true);
    let from = null;
    panel.addEventListener('pointerdown', e => { from = e.clientY; });
    addEventListener('pointermove', e => {
        if (from === null) return;
        const down = Math.max(0, e.clientY - from);
        if (down > 4) panel.classList.add('dragging');
        panel.style.setProperty('--drag', `${down}px`);
    });
    const drop = e => {
        if (from === null) return;
        const down = e.clientY - from, dragged = panel.classList.contains('dragging'); from = null;
        panel.classList.remove('dragging'); panel.style.removeProperty('--drag');
        if (e.type === 'pointerup' && down > panel.offsetHeight * .3) show(false);
        // A swipe that starts on the switch moves the panel, it doesn't flip the switch.
        if (dragged) { const stop = c => { c.preventDefault(); c.stopPropagation(); }; panel.addEventListener('click', stop, { capture: true, once: true }); setTimeout(() => panel.removeEventListener('click', stop, true), 50); }
    };
    addEventListener('pointerup', drop, true); addEventListener('pointercancel', drop, true);
}
