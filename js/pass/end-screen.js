import { ctx } from './ctx.js';
import { go } from './story.js';

const $ = id => document.getElementById(id);

// The end screen: when the last screen's bar fills, the share pictures (the rider's own story only) and
// the ways on (the profile, Get yours on a shared story) come up over it, with Watch again.
export function endScreen(pictures, links) {
    const end = $('passEnd'), pics = $('endPics'), actions = $('endActions');
    for (const type of ['pointerdown', 'pointerup', 'click']) end.addEventListener(type, e => e.stopPropagation());
    let drawn = false;
    pics.hidden = !pictures;
    // Touch swipes scroll the row natively; a mouse wheel and a mouse drag scroll it sideways too.
    pics.addEventListener('wheel', e => { if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) { pics.scrollLeft += e.deltaY; e.preventDefault(); } }, { passive: false });
    let drag = null;
    pics.addEventListener('pointerdown', e => { if (e.pointerType === 'mouse') drag = { x: e.clientX, left: pics.scrollLeft, moved: false }; });
    addEventListener('pointermove', e => { if (!drag) return; const dx = e.clientX - drag.x; if (Math.abs(dx) > 4) { drag.moved = true; pics.style.scrollSnapType = 'none'; } pics.scrollLeft = drag.left - dx; });
    // Capture phase: the end screen stops pointerup from bubbling to the story.
    addEventListener('pointerup', () => { if (!drag) return; const moved = drag.moved; drag = null; pics.style.scrollSnapType = ''; if (moved) pics.addEventListener('click', e => { e.stopPropagation(); e.preventDefault(); }, { capture: true, once: true }); }, true);
    ctx.onEnd = async () => {
        const again = document.createElement('button');
        again.type = 'button'; again.className = 'storyBtn'; again.textContent = 'Watch again';
        again.addEventListener('click', () => { end.classList.remove('open'); end.hidden = true; go(0); });
        actions.replaceChildren(again, ...links());
        end.hidden = false; void end.offsetWidth; end.classList.add('open');
        if (pictures && !drawn) {
            drawn = true;
            try { await pictures(pics, pics.getBoundingClientRect().width * .75); } catch (error) { console.error('Annual Pass end pictures failed:', error); pics.hidden = true; }
        }
    };
}
