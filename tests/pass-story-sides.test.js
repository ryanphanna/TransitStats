// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest';
import { initStory } from '../js/pass/story.js';

const tick = () => new Promise(resolve => setTimeout(resolve, 0));

describe('Annual Pass: the page around the story', () => {
    it('hands the scene colour to the sides on a wide screen and paints the page itself on a phone', async () => {
        document.body.innerHTML = `<div id="phone"><div id="bars"></div>${'<section class="screen" data-bg="#111111"></section>'.repeat(5)}<section class="screen" data-bg="#b06a5c"></section><div id="prev"></div><div id="next"></div></div>`;
        const narrow = { matches: false, addEventListener: (_, fn) => { narrow.change = fn; } };
        vi.stubGlobal('matchMedia', query => (query.includes('max-width') ? narrow : { matches: false }));
        const phone = document.getElementById('phone'), root = document.documentElement;
        initStory({ night: 1 });

        phone.style.setProperty('--bg', '#4a3d5c');
        await tick();
        expect(root.style.getPropertyValue('--scene')).toBe('#4a3d5c');
        expect(document.body.style.backgroundColor).toBe('');   // pass.css mixes the darker shade

        narrow.matches = true; narrow.change();
        expect(document.body.style.backgroundColor).toBe('rgb(74, 61, 92)');
        narrow.matches = false; narrow.change();
        expect(document.body.style.backgroundColor).toBe('');

        // While the summary opens over the ticket, the sides head for the summary colour already.
        // The story switches its own transition off here; the sides must still fade.
        phone.style.transition = 'none';
        phone.classList.add('irising');
        await tick();
        expect(root.style.getPropertyValue('--scene')).toBe('#b06a5c');
        expect(root.style.transition).toContain('1.3s');

        // Once the story's transitions are back, so are the sides'.
        phone.style.transition = 'background-color 0.9s';
        phone.classList.remove('irising');
        await tick();
        expect(root.style.transition).toContain('0.9s');
        vi.unstubAllGlobals();
    });
});
