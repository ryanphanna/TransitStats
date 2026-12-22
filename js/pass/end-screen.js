import { ctx } from './ctx.js';
import { go } from './story.js';

const $ = id => document.getElementById(id);

// The end screen, when the last screen's bar fills or it is tapped. The rider's own story gets a screen of its own
// in its own colour, with the share pictures; a shared story's ways on (the profile, Get yours) come up over the
// last screen. Both have a replay icon (Watch again) at the top right.
const END_BG = '#34504d';
export function endScreen(pictures, links) {
    const end = $('passEnd'), pics = $('endPics'), actions = $('endActions');
    for (const type of ['pointerdown', 'pointerup', 'click']) end.addEventListener(type, e => e.stopPropagation());
    let drawn = false;
    pics.hidden = !pictures;
    end.classList.toggle('full', !!pictures);
    // Touch swipes scroll the row natively; a mouse wheel and a mouse drag scroll it sideways too.
    pics.addEventListener('wheel', e => { if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) { pics.scrollLeft += e.deltaY; e.preventDefault(); } }, { passive: false });
    let drag = null;
    pics.addEventListener('pointerdown', e => { if (e.pointerType === 'mouse') drag = { x: e.clientX, left: pics.scrollLeft, moved: false }; });
    addEventListener('pointermove', e => { if (!drag) return; const dx = e.clientX - drag.x; if (Math.abs(dx) > 4) { drag.moved = true; pics.style.scrollSnapType = 'none'; } pics.scrollLeft = drag.left - dx; });
    // Capture phase: the end screen stops pointerup from bubbling to the story.
    addEventListener('pointerup', () => { if (!drag) return; const moved = drag.moved; drag = null; pics.style.scrollSnapType = ''; if (moved) pics.addEventListener('click', e => { e.stopPropagation(); e.preventDefault(); }, { capture: true, once: true }); }, true);
    const close = () => { end.classList.remove('open'); end.hidden = true; };
    $('endAgain').addEventListener('click', () => { close(); go(0); });
    // Back from here is the last screen, not the one before it.
    addEventListener('keydown', e => {
        if (e.key !== 'ArrowLeft' || end.hidden) return;
        e.stopImmediatePropagation(); close(); ctx.phone.style.setProperty('--bg', ctx.screens[ctx.cur].dataset.bg);
    }, true);
    ctx.onEnd = async () => {
        if (!end.hidden) return;
        actions.replaceChildren(...links());
        if (pictures) { ctx.phone.style.setProperty('--bg', END_BG); $('bars').lastElementChild.className = 'done'; }
        end.hidden = false; void end.offsetWidth; end.classList.add('open');
        if (pictures && !drawn) {
            drawn = true;
            try { await pictures(pics, pics.getBoundingClientRect().width * .64); } catch (error) { console.error('Annual Pass end pictures failed:', error); pics.hidden = true; }
        }
    };
}
